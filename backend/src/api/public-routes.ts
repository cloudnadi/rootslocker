import type { AnonymousAuth } from '../auth/context';
import { Router } from '../lib/http';
import { COUNTRIES, estimateInternationalShipping } from '@rootslocker/shared';
import { z } from 'zod';
import { parse } from '../lib/validation';
import * as catalog from '../services/catalog';
import { getPublicConfig } from '../services/config';
import { getPublishedContent } from '../services/content';
import type { Deps } from '../services/context';
import type { CaptchaAction } from '../integrations/captcha';
import { FORM_LIMIT, limitByIp, rejectHoneypot, requireCaptcha } from '../services/abuse';
import { createContactTicket } from '../services/support';
import { startSignUp, verifySignUp } from '../services/signup';
import { previewGift } from '../services/gifts';
import { handlePaymentWebhook } from '../services/payments';
import { createQuoteRequest } from '../services/quote-requests';
import * as shipCheck from '../services/ship-check';
import { trackShipmentPublic } from '../services/public-tracking';
import * as walkIn from '../services/walk-in-quotes';
import * as benefits from '../benefits';

/** Public tracking lookups per IP: enough for a person checking a few parcels, too few to guess shipment numbers. */
const TRACK_LIMIT = { max: 20, windowSeconds: 600 } as const;

async function guardForm(deps: Deps, scope: string, action: CaptchaAction, req: { body: unknown; ip?: string }) {
  rejectHoneypot(req.body);
  await limitByIp(deps, { scope, ...FORM_LIMIT }, req.ip);
  await requireCaptcha(deps, req.body, req.ip, action);
}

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
  // Forms (each one can send e-mail or create a ticket): honeypot, then per-IP limit (5 per 5 min), then bot check.
  r.post('/public/contact', async (req) => {
    await guardForm(deps(), 'contact', 'contact', req); // also the gift hamper form, which sends a contact message
    return createContactTicket(deps(), req.body);
  }, 201);
  r.post('/public/quote-requests', async (req) => {
    await guardForm(deps(), 'quote', 'quote_request', req);
    return createQuoteRequest(deps(), req.body);
  }, 201);
  // Sign-up (BUG-012): Cognito self sign-up is off; these never reveal whether an email has an account.
  r.post('/public/sign-up', (req) => { rejectHoneypot(req.body); return startSignUp(deps(), req.body, req.ip); }, 202);
  r.post('/public/sign-up/verify', (req) => verifySignUp(deps(), req.body, req.ip), 201);
  // "Can I ship this?" — rate-limited per IP here and by WAF; AI calls are also capped per day.
  r.get('/public/ship-check/options', () => shipCheck.publicOptions(deps()));
  // Customer-facing rule data for the build-time snapshot of the "Can I send X to Y?" pages.
  r.get('/public/ship-check/rules', () => shipCheck.publicRules(deps()));
  r.post('/public/ship-check/classify', async (req) => {
    shipCheck.validateQuantity(req.body); // bad input costs nothing: no captcha check, no AI call
    await requireCaptcha(deps(), req.body, req.ip, 'ship_check'); // before any AI call
    return shipCheck.classifyProduct(deps(), req.body, [{ kind: 'ip', ip: req.ip }]);
  });
  // Public tracking: shipment number + destination postcode (POST, so the postcode never sits in a URL or log line).
  // "Stop welcome offer emails" link: signed per customer, so no sign-in is needed.
  r.post('/public/welcome-offer/opt-out', async (req) => {
    await limitByIp(deps(), { scope: 'welcome-opt-out', ...TRACK_LIMIT }, req.ip);
    return benefits.optOutOfWelcome(deps(), req.body);
  });
  // "Unsubscribe" link in offer emails: signed per customer in the same way.
  r.post('/public/marketing/unsubscribe', async (req) => {
    await limitByIp(deps(), { scope: 'marketing-unsubscribe', ...TRACK_LIMIT }, req.ip);
    return benefits.unsubscribeFromMarketing(deps(), req.body);
  });
  r.post('/public/track', async (req) => {
    await limitByIp(deps(), { scope: 'track', ...TRACK_LIMIT }, req.ip);
    return trackShipmentPublic(deps(), req.body);
  });
  // A walk-in quote's payment page: the secret token in the link is the only key, always sent in the body (POST), so it
  // never sits in an API log line.
  const walkInLimit = (req: { ip?: string }) => limitByIp(deps(), { scope: 'walk-in-quote', max: 60, windowSeconds: 600 }, req.ip);
  const tokenOf = (body: unknown) => String((body as { token?: unknown } | undefined)?.token ?? '');
  r.post('/public/walk-in-quotes/{id}', async (req) => { await walkInLimit(req); return walkIn.publicWalkInQuote(deps(), req.params.id!, tokenOf(req.body)); });
  r.post('/public/walk-in-quotes/{id}/checkout', async (req) => { await walkInLimit(req); return walkIn.startWalkInCheckout(deps(), req.params.id!, req.body); });
  r.post('/public/walk-in-quotes/{id}/confirm', async (req) => { await walkInLimit(req); return walkIn.confirmWalkInPayment(deps(), req.params.id!, req.body); });
  r.post('/public/walk-in-quotes/{id}/invoice', async (req) => { await walkInLimit(req); return walkIn.publicWalkInInvoice(deps(), req.params.id!, tokenOf(req.body)); });
  r.post('/public/walk-in-quotes/{id}/email-invoice', async (req) => {
    await limitByIp(deps(), { scope: 'walk-in-invoice-email', max: 5, windowSeconds: 600 }, req.ip);
    return walkIn.emailWalkInInvoice(deps(), req.params.id!, req.body);
  });
  r.post('/public/ship-check/check', (req) => shipCheck.checkSelection(deps(), req.body));
  r.post('/public/shipping-estimate', async (req) => {
    const data = parse(z.object({ weightGrams: z.number().int().positive().max(100_000), country: z.string().length(2) }), req.body);
    const config = await deps().repos.config.get();
    return { options: estimateInternationalShipping(data, config.carriers, { pct: config.shippingHandlingFeePct, minInr: config.shippingHandlingFeeMinInr }), disclaimerKey: 'shipping.estimate.disclaimer' };
  });
  return r;
}
