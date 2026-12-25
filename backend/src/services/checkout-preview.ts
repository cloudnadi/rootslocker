import { z } from 'zod';
import { priceLocalGift, type QuotationLine } from '@rootslocker/shared';
import { previewCredit, previewOffer, type OfferCheckout } from '../benefits';
import { badRequest } from '../lib/errors';
import { parse } from '../lib/validation';
import type { Deps } from './context';
import { storeOrderInput, storeOrderLines } from './payments';
import { getActiveProfile } from './profile';
import { getCustomerQuotation, transactionTypeFor } from './quotations';
import { taxContextFor } from './tax-context';

export const checkoutPreviewInput = z.object({
  context: z.discriminatedUnion('type', [
    z.object({ type: z.literal('QUOTATION'), quotationId: z.string().min(1).max(64) }),
    z.object({ type: z.literal('STORE_ORDER'), items: storeOrderInput.shape.items }),
    z.object({ type: z.literal('GIFT'), productId: z.string().min(1).max(64), quantity: z.number().int().min(1).max(50) }),
  ]),
  code: z.string().trim().max(40).optional(),
});

/**
 * What the customer would pay for a quotation, a Shop cart or a gift delivered in India, with the offer that applies
 * (their code, or an automatic offer), and the RootsLocker Credit they can use. Nothing is reserved: the same check
 * runs again when they confirm.
 */
export async function checkoutPreview(deps: Deps, userId: string, input: unknown) {
  const { context, code } = parse(checkoutPreviewInput, input);
  const profile = await getActiveProfile(deps, userId);
  let checkout: OfferCheckout;
  if (context.type === 'QUOTATION') {
    const q = await getCustomerQuotation(deps, userId, context.quotationId);
    checkout = { userId, orderType: transactionTypeFor(q.subjectType), subjectId: q.subjectId, lines: q.lines, destination: profile.country, tax: await taxContextFor(deps, userId, { subjectType: q.subjectType, subjectId: q.subjectId }) };
  } else if (context.type === 'STORE_ORDER') {
    const items: { unitPriceInr: number; quantity: number }[] = [];
    for (const line of context.items) {
      const p = await deps.repos.products.get(line.productId);
      if (!p || p.status !== 'PUBLISHED') throw badRequest('A product in your cart is no longer available');
      items.push({ unitPriceInr: p.priceInr, quantity: line.quantity });
    }
    checkout = { userId, orderType: 'STORE_ORDER', lines: storeOrderLines(items), destination: profile.country };
  } else {
    const p = await deps.repos.products.get(context.productId);
    if (!p || p.status !== 'PUBLISHED') throw badRequest('This hamper is no longer available');
    const lines: QuotationLine[] = priceLocalGift(p.priceInr, context.quantity, await deps.repos.config.get()).lines;
    checkout = { userId, orderType: 'GIFT_HAMPER', lines, destination: profile.country };
  }
  const offer = await previewOffer(deps, checkout, code);
  // RootsLocker Credit the customer can use on top, after the offer (absent while credit is switched off).
  const credit = await previewCredit(deps, checkout, offer.discountInr);
  return credit.enabled ? { ...offer, credit } : offer;
}
