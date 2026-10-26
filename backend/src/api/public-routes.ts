import type { AnonymousAuth } from '../auth/context';
import { Router } from '../lib/http';
import { COUNTRIES, estimateInternationalShipping } from '@rootslocker/shared';
import { z } from 'zod';
import { parse } from '../lib/validation';
import * as catalog from '../services/catalog';
import { getPublicConfig } from '../services/config';
import { getPublishedContent } from '../services/content';
import type { Deps } from '../services/context';
import { createContactTicket } from '../services/support';
import { previewGift } from '../services/gifts';
import { handlePaymentWebhook } from '../services/payments';
import { createQuoteRequest } from '../services/quote-requests';
import * as shipCheck from '../services/ship-check';

/** Unauthenticated endpoints. Protected by WAF rate-based rules; responses contain no PII. */
export function publicRouter(deps: () => Deps) {
  const r = new Router<AnonymousAuth>();
  r.get('/public/health', async () => ({ ok: true }));
  r.get('/public/config', async () => ({ ...(await getPublicConfig(deps())), countries: COUNTRIES }));
  r.get('/public/content/{slug}', (req) => getPublishedContent(deps(), req.params.slug!, req.query.locale));
  r.get('/public/products', async (req) => ({
    items: await catalog.listPublicProducts(deps(), { category: req.query.category, collection: req.query.collection, country: req.query.country, kind: req.query.kind, occasion: req.query.occasion }),
  }));
  r.get('/public/products/{slug}', (req) => catalog.getPublicProduct(deps(), req.params.slug!, req.query.country));
  r.get('/public/categories', async () => ({ items: await catalog.listCategories(deps()) }));
  r.post('/public/gift-quote', (req) => previewGift(deps(), req.body));
  // Razorpay → us. Authenticated by the HMAC signature over the raw body, not by a user token.
  r.post('/public/webhooks/razorpay', (req) => handlePaymentWebhook(deps(), 'RAZORPAY', req.headers, req.rawBody));
  r.post('/public/contact', (req) => createContactTicket(deps(), req.body), 201);
  r.post('/public/quote-requests', (req) => createQuoteRequest(deps(), req.body), 201);
  // "Can I ship this?" — rate-limited per IP here and by WAF; AI calls are also capped per day.
  r.get('/public/ship-check/options', () => shipCheck.publicOptions(deps()));
  r.post('/public/ship-check/classify', (req) => shipCheck.classifyProduct(deps(), req.body, [{ kind: 'ip', ip: req.ip }]));
  r.post('/public/ship-check/check', (req) => shipCheck.checkSelection(deps(), req.body));
  r.post('/public/shipping-estimate', async (req) => {
    const data = parse(z.object({ weightGrams: z.number().int().positive().max(100_000), country: z.string().length(2) }), req.body);
    const config = await deps().repos.config.get();
    return { options: estimateInternationalShipping(data, config.carriers), disclaimerKey: 'shipping.estimate.disclaimer' };
  });
  return r;
}
