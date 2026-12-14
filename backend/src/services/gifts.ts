import { z } from 'zod';
import {
  GIFT_ORDER_NEXT_ACTION,
  GIFT_ORDER_STATUSES,
  GIFT_ORDER_TRANSITIONS,
  OCCASIONS,
  assertTransition,
  checkRestrictions,
  earliestGiftDate,
  estimateInternationalShipping,
  getCountry,
  priceLocalGift,
  type GiftOrder,
  type GiftOrderStatus,
  type NextAction,
  type Order,
  type Payment,
  type Product,
  SUPPORTED_DESTINATION_CODES,
} from '@rootslocker/shared';
import { AppError, badRequest } from '../lib/errors';
import { humanRef, newId } from '../lib/ids';
import { isoDate, parse, phone, requiredText, text } from '../lib/validation';
import { audit } from './audit';
import type { Actor, AdminActor, Deps } from './context';
import { sendEnquiryEmails } from './enquiry-emails';
import { notify } from './notifications';
import { startPaymentOrComplete } from './payments';
import { benefitsReleased, placeOrderWithOffer, withCredit, withOffer } from '../benefits';
import { getActiveProfile, requireBillingAddress } from './profile';
import { subjectCompleted } from './rewards-hooks';

/**
 * Gift hampers delivered to a recipient.
 *  LOCAL (India): priced at checkout (hamper + configured delivery fee), order + payment created
 *                 immediately after explicit confirmation.
 *  INTERNATIONAL: hampers contain food, so eligibility for the destination is checked and the
 *                 shipping is QUOTED by RootsLocker; the customer approves the quotation before paying.
 */

const recipientSchema = z.object({
  name: requiredText(120),
  phone,
  email: z.string().trim().toLowerCase().email().max(200).optional(),
  line1: requiredText(200),
  line2: text(200).optional(),
  city: requiredText(100),
  region: text(100).default(''),
  postalCode: requiredText(20),
  country: z.string().trim().length(2).transform((s) => s.toUpperCase()),
});

export const giftOrderInput = z.object({
  productId: z.string().min(1),
  quantity: z.number().int().min(1).max(20).default(1),
  mode: z.enum(['LOCAL', 'INTERNATIONAL']),
  recipient: recipientSchema,
  occasion: z.enum(OCCASIONS).optional(),
  giftMessage: text(1000).optional(),
  senderName: requiredText(120),
  hidePrices: z.boolean().default(true),
  preferredDeliveryDate: isoDate.optional(),
  specialInstructions: text(500).optional(),
  acknowledgeWarnings: z.boolean().default(false),
  /** Explicit confirmation: LOCAL orders create a payable order immediately. */
  confirm: z.literal(true),
  /** LOCAL only: total the customer saw (INR paise) — guards against price changes. */
  expectedTotalInr: z.number().int().optional(),
  /** LOCAL only: discount code the customer entered, and the discount they were shown (checked again here). */
  offerCode: z.string().trim().max(40).optional(),
  expectedDiscountInr: z.number().int().nonnegative().optional(),
  /** RootsLocker Credit to use (paise, whole rupees). */
  creditInr: z.number().int().nonnegative().max(100_000_000).optional(),
});

/**
 * A signed-in customer's request for a custom hamper (no catalogue product yet): stored as a gift order in status
 * REQUESTED so it shows in "My gifts" straight away, and the team is e-mailed like a contact message.
 */
export const customGiftRequestInput = z.object({
  occasion: z.enum(OCCASIONS),
  /** A custom hamper needs a budget; a ready-made hamper the customer picked has its own price. */
  budget: z.object({ amount: z.number().positive().max(1e8), currency: z.string().trim().length(3).transform((s) => s.toUpperCase()) }).optional(),
  /** Name of the ready-made hamper the customer is interested in, if any. */
  hamperName: text(120).optional(),
  recipient: recipientSchema,
  preferredDeliveryDate: isoDate,
  /** What the sender has in mind: contents, dietary needs, a ready-made hamper they are interested in. */
  details: text(2000).optional(),
  giftMessage: text(1000).optional(),
  senderName: requiredText(120),
  consent: z.literal(true, { error: 'Please accept the privacy policy' }),
});

export async function createCustomGiftRequest(deps: Deps, userId: string, input: unknown, actor: Actor) {
  const data = parse(customGiftRequestInput, input);
  const profile = await getActiveProfile(deps, userId);
  const config = await deps.repos.config.get();
  const mode = data.recipient.country === 'IN' ? 'LOCAL' : 'INTERNATIONAL';
  validateRecipient(mode, data.recipient, [...SUPPORTED_DESTINATION_CODES]);
  if (data.giftMessage && data.giftMessage.length > config.giftMessageMaxLength) {
    throw badRequest(`Gift message can be at most ${config.giftMessageMaxLength} characters`);
  }
  const earliest = earliestGiftDate(deps.clock.now(), config.giftMinLeadDays);
  if (data.preferredDeliveryDate.slice(0, 10) < earliest) throw badRequest(`The earliest possible delivery date is ${earliest}`);

  const now = deps.clock.now().toISOString();
  const gift: GiftOrder = {
    id: newId(),
    giftOrderNumber: humanRef('GF'),
    userId,
    mode,
    status: 'REQUESTED',
    productName: data.hamperName || 'Custom gift hamper',
    quantity: 1,
    unitPriceInr: 0,
    deliveryFeeInr: 0,
    budget: data.budget,
    requestDetails: data.details,
    recipient: data.recipient,
    occasion: data.occasion,
    giftMessage: data.giftMessage,
    senderName: data.senderName,
    hidePrices: true,
    preferredDeliveryDate: data.preferredDeliveryDate,
    restrictionWarnings: [],
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
  await deps.repos.giftOrders.create(gift);
  await audit(deps, actor, 'gift_order.requested', { type: 'GIFT_ORDER', id: gift.id, userId }, undefined, { mode, budget: data.budget, hamper: data.hamperName });
  await notify(deps, userId, 'GIFT_ORDER_RECEIVED', { giftOrderNumber: gift.giftOrderNumber, recipient: gift.recipient.name }, `/account/gifts/view/?id=${gift.id}`);
  const r = data.recipient;
  const { acknowledgementSent } = await sendEnquiryEmails(deps, {
    kind: 'GIFT',
    reference: gift.giftOrderNumber,
    adminPath: `/admin/gifts/view/?id=${encodeURIComponent(gift.id)}`,
    name: profile.fullName,
    email: profile.email,
    details: [
      `Occasion: ${data.occasion}`,
      `Hamper: ${data.hamperName || 'Custom hamper'}`,
      `Budget: ${data.budget ? `${data.budget.amount} ${data.budget.currency}` : '(not given)'}`,
      `Delivery date: ${data.preferredDeliveryDate}`,
      `Recipient: ${r.name}, phone ${r.phone}`,
      `Address: ${[r.line1, r.line2, r.city, r.region, r.postalCode, r.country].filter(Boolean).join(', ')}`,
      `Card message: ${data.giftMessage || '(none)'}`,
      `Details: ${data.details || '(none)'}`,
    ].join('\n'),
  });
  return { giftOrder: withGiftNextAction(gift), acknowledgementSent };
}

export function withGiftNextAction(g: GiftOrder) {
  return { ...g, nextAction: GIFT_ORDER_NEXT_ACTION[g.status] };
}

async function loadHamper(deps: Deps, productId: string): Promise<Product> {
  const p = await deps.repos.products.get(productId);
  if (!p || p.kind !== 'HAMPER' || p.status !== 'PUBLISHED') throw badRequest('This gift hamper is not available');
  return p;
}

function validateRecipient(mode: 'LOCAL' | 'INTERNATIONAL', r: z.infer<typeof recipientSchema>, supported: string[]) {
  const info = getCountry(r.country);
  if (!info) throw badRequest('Unsupported recipient country');
  if (mode === 'LOCAL' && r.country !== 'IN') throw badRequest('Local delivery is only available to addresses in India');
  if (mode === 'INTERNATIONAL') {
    if (r.country === 'IN') throw badRequest('For recipients in India, choose delivery within India');
    if (!supported.includes(r.country)) throw badRequest('We do not deliver gifts to this country yet');
  }
  if (info.postalCodePattern && !new RegExp(info.postalCodePattern).test(r.postalCode)) {
    throw badRequest(`Invalid ${info.postalCodeLabel.toLowerCase()} for ${info.name}`);
  }
}

/** Preview used by the gift checkout (public: no login needed to see prices). */
export async function previewGift(deps: Deps, input: unknown) {
  const data = parse(z.object({ productId: z.string(), quantity: z.number().int().min(1).max(20).default(1), mode: z.enum(['LOCAL', 'INTERNATIONAL']), country: z.string().length(2).optional() }), input);
  const p = await loadHamper(deps, data.productId);
  const config = await deps.repos.config.get();
  const common = { earliestDeliveryDate: earliestGiftDate(deps.clock.now(), config.giftMinLeadDays), giftMessageMaxLength: config.giftMessageMaxLength };
  if (data.mode === 'LOCAL') {
    if (p.localDelivery === false) throw badRequest('This hamper is not available for delivery within India');
    return { mode: 'LOCAL' as const, ...priceLocalGift(p.priceInr, data.quantity, config), deliveryDays: config.giftLocalDeliveryDays, ...common };
  }
  if (p.internationalDelivery === false) throw badRequest('This hamper cannot be shipped internationally');
  const country = data.country?.toUpperCase();
  const restrictions = checkRestrictions({ flags: p.restrictionFlags, eligibility: p.shippingEligibility, destinationCountry: country, allowedCountries: p.allowedCountries, countryRestrictions: config.countryRestrictions });
  const estimate = country && p.weightGrams ? estimateInternationalShipping({ weightGrams: p.weightGrams * data.quantity, country }, config.carriers, { pct: config.shippingHandlingFeePct, minInr: config.shippingHandlingFeeMinInr })[0] : undefined;
  return {
    mode: 'INTERNATIONAL' as const,
    hamperTotalInr: p.priceInr * data.quantity,
    shippingEstimateInr: estimate ? (estimate.shippingChargeInr ?? estimate.amountInr) : undefined, // carrier + shipping handling fee, as the calculator shows it
    estimatedDays: estimate?.estimatedDays,
    restrictions,
    quoteRequired: true,
    ...common,
  };
}

export type CreateGiftOrderResult =
  | { requiresAcknowledgement: true; warningKeys: string[] }
  | { giftOrder: GiftOrder & { nextAction: NextAction }; order?: Order; payment?: Payment };

export async function createGiftOrder(deps: Deps, userId: string, input: unknown, actor: Actor): Promise<CreateGiftOrderResult> {
  const data = parse(giftOrderInput, input);
  const profile = await getActiveProfile(deps, userId);
  // A hamper delivered within India is paid for at once, so its invoice needs the billing address now.
  if (data.mode === 'LOCAL') await requireBillingAddress(deps, userId);
  const config = await deps.repos.config.get();
  const p = await loadHamper(deps, data.productId);
  if (p.stock < data.quantity) throw badRequest(`Only ${p.stock} of this hamper left`);
  if (data.mode === 'LOCAL' && p.localDelivery === false) throw badRequest('This hamper is not available for delivery within India');
  if (data.mode === 'INTERNATIONAL' && p.internationalDelivery === false) throw badRequest('This hamper cannot be shipped internationally');
  validateRecipient(data.mode, data.recipient, [...SUPPORTED_DESTINATION_CODES]);
  if (data.giftMessage && data.giftMessage.length > config.giftMessageMaxLength) {
    throw badRequest(`Gift message can be at most ${config.giftMessageMaxLength} characters`);
  }
  const earliest = earliestGiftDate(deps.clock.now(), config.giftMinLeadDays);
  if (data.preferredDeliveryDate && data.preferredDeliveryDate.slice(0, 10) < earliest) {
    throw badRequest(`The earliest possible delivery date is ${earliest}`);
  }

  let warnings: string[] = [];
  let flags: GiftOrder['restrictionWarnings'] = [];
  if (data.mode === 'INTERNATIONAL') {
    const check = checkRestrictions({ flags: p.restrictionFlags, eligibility: p.shippingEligibility, destinationCountry: data.recipient.country, allowedCountries: p.allowedCountries, countryRestrictions: config.countryRestrictions });
    if (!check.canProceed) throw badRequest(`This hamper cannot be shipped to ${getCountry(data.recipient.country)?.name ?? data.recipient.country}`);
    warnings = check.warningKeys;
    flags = check.flags;
  }
  if (warnings.length && !data.acknowledgeWarnings) return { requiresAcknowledgement: true as const, warningKeys: warnings };

  const now = deps.clock.now().toISOString();
  const gift: GiftOrder = {
    id: newId(),
    giftOrderNumber: humanRef('GF'),
    userId,
    mode: data.mode,
    status: data.mode === 'LOCAL' ? 'PENDING_PAYMENT' : 'QUOTATION_PENDING',
    productId: p.id,
    productName: p.name,
    quantity: data.quantity,
    unitPriceInr: p.priceInr,
    deliveryFeeInr: data.mode === 'LOCAL' ? config.giftLocalDeliveryFeeInr : 0,
    recipient: data.recipient,
    occasion: data.occasion,
    giftMessage: data.giftMessage,
    senderName: data.senderName,
    hidePrices: data.hidePrices,
    preferredDeliveryDate: data.preferredDeliveryDate,
    specialInstructions: data.specialInstructions,
    restrictionWarnings: flags,
    createdAt: now,
    updatedAt: now,
    version: 1,
  };

  let order: Order | undefined;
  let payment: Payment | undefined;
  if (data.mode === 'LOCAL') {
    const { lines, totalInr } = priceLocalGift(p.priceInr, data.quantity, config);
    if (data.expectedTotalInr !== undefined && data.expectedTotalInr !== totalInr) {
      throw new AppError(409, 'PRICE_CHANGED', 'The price changed. Please review your gift order again.');
    }
    // Customers are billed in INR; their own currency is only shown beside it as an approximation.
    const converted = { amount: totalInr, rate: 1 };
    const currency = 'INR' as const;
    const fullPrice: Order = {
      id: newId(),
      orderNumber: humanRef('ORD'),
      userId,
      transactionType: 'GIFT_HAMPER',
      status: 'PENDING_PAYMENT',
      subjectType: 'GIFT_ORDER',
      subjectId: gift.id,
      amount: { amount: converted.amount, currency },
      baseAmountInr: totalInr,
      exchangeRate: converted.rate,
      items: lines.map((l) => ({ productId: l.code === 'PRODUCT' ? p.id : undefined, description: l.label, quantity: 1, unitPriceInr: l.amount, ...(l.code !== 'PRODUCT' ? { code: l.code } : {}), ...(l.code === 'PRODUCT' && p.hsnCode ? { hsnCode: p.hsnCode } : {}) })),
      createdAt: now,
      updatedAt: now,
      version: 1,
    };
    gift.orderId = fullPrice.id;
    // The gift, its order and any offer use are written together: all or nothing.
    ({ order } = await placeOrderWithOffer(
      deps,
      { userId, orderType: 'GIFT_HAMPER', lines, destination: profile.country },
      { code: data.offerCode, expectedDiscountInr: data.expectedDiscountInr, creditInr: data.creditInr },
      (offer, credit) => {
        const o = withCredit(withOffer(fullPrice, offer), credit.draft, credit.earnableInr);
        return { result: { order: o }, ops: [deps.repos.orders.createOp(o), deps.repos.giftOrders.createOp(gift)] };
      },
    ));
    payment = await startPaymentOrComplete(deps, order, profile.email, actor);
  } else {
    await deps.repos.giftOrders.create(gift);
  }
  await audit(deps, actor, 'gift_order.created', { type: 'GIFT_ORDER', id: gift.id, userId }, undefined, { mode: gift.mode, productId: p.id, quantity: gift.quantity });
  await notify(deps, userId, 'GIFT_ORDER_RECEIVED', { giftOrderNumber: gift.giftOrderNumber, recipient: gift.recipient.name }, `/account/gifts/view/?id=${gift.id}`);
  // An order an offer made free is already paid, which moved the gift on.
  const latest = payment?.status === 'PAID' ? await deps.repos.giftOrders.getOrThrow(gift.id, 'Gift order') : gift;
  return { giftOrder: withGiftNextAction(latest), order, payment };
}

export async function listCustomerGifts(deps: Deps, userId: string) {
  return (await deps.repos.giftOrders.listAllByOwner(userId)).map(withGiftNextAction);
}

export async function getCustomerGift(deps: Deps, userId: string, id: string) {
  const g = await deps.repos.giftOrders.getOwned(id, userId, 'Gift order');
  const quotations = (await deps.repos.quotations.listAllByOwner(userId)).filter((q) => q.subjectId === id && q.status !== 'DRAFT');
  return { ...withGiftNextAction(g), quotations };
}

export async function cancelCustomerGift(deps: Deps, userId: string, id: string, actor: Actor) {
  const g = await deps.repos.giftOrders.getOwned(id, userId, 'Gift order');
  if (!['REQUESTED', 'QUOTATION_PENDING', 'QUOTATION_SENT', 'PENDING_PAYMENT'].includes(g.status)) {
    throw badRequest('This gift is already being prepared. Please contact support to change it.');
  }
  const saved = await transitionGift(deps, g, 'CANCELLED', { cancelledReason: 'Cancelled by customer' });
  if (g.orderId) {
    const order = await deps.repos.orders.get(g.orderId);
    if (order && order.status === 'PENDING_PAYMENT') {
      await deps.repos.orders.save({ ...order, status: 'CANCELLED' });
      await benefitsReleased(deps, order.id, actor);
    }
  }
  await audit(deps, actor, 'gift_order.cancelled', { type: 'GIFT_ORDER', id, userId }, g, saved);
  return withGiftNextAction(saved);
}

/** Status change used by other workflows (quotation sent/approved, payment recorded). */
export async function transitionGift(deps: Deps, g: GiftOrder, status: GiftOrderStatus, changes: Partial<GiftOrder> = {}) {
  if (g.status !== status) assertTransition('GiftOrder', GIFT_ORDER_TRANSITIONS, g.status, status);
  return deps.repos.giftOrders.save({ ...g, ...changes, status });
}

/** Called when the gift's order is paid: reserve stock and move the gift to PAID. */
export async function onGiftPaid(deps: Deps, giftId: string) {
  const g = await deps.repos.giftOrders.getOrThrow(giftId, 'Gift order');
  // A gift the team already moved on (prepared or sent before the payment was recorded) keeps its status and stock.
  if (g.status !== 'PENDING_PAYMENT') return g;
  const p = g.productId ? await deps.repos.products.get(g.productId) : undefined;
  if (p) {
    const stock = Math.max(0, p.stock - g.quantity);
    await deps.repos.products.save({ ...p, stock, status: stock === 0 && p.status === 'PUBLISHED' ? 'OUT_OF_STOCK' : p.status });
  }
  return transitionGift(deps, g, 'PAID');
}

// ---------------------------------------------------------------------------
// Admin
// ---------------------------------------------------------------------------

export const adminUpdateGiftInput = z.object({
  expectedVersion: z.number().int(),
  status: z.enum(GIFT_ORDER_STATUSES).optional(),
  carrierCode: text(40).optional(),
  trackingNumber: text(80).optional(),
  cancelledReason: text(500).optional(),
});

export async function adminGetGift(deps: Deps, id: string) {
  const g = await deps.repos.giftOrders.getOrThrow(id, 'Gift order');
  const [customer, quotations, product, auditTrail] = await Promise.all([
    deps.repos.users.get(g.userId),
    deps.repos.quotations.listAllByOwner(g.userId),
    g.productId ? deps.repos.products.get(g.productId) : undefined,
    deps.repos.audit.forEntity('GIFT_ORDER', id),
  ]);
  const config = await deps.repos.config.get();
  const estimate = g.mode === 'INTERNATIONAL' && product?.weightGrams
    ? estimateInternationalShipping({ weightGrams: product.weightGrams * g.quantity, country: g.recipient.country }, config.carriers)[0]
    : undefined;
  return {
    ...withGiftNextAction(g),
    customer: customer && { userId: customer.userId, fullName: customer.fullName, email: customer.email, preferredCurrency: customer.preferredCurrency, lockerId: customer.lockerId },
    hamperContents: product?.hamperContents ?? [],
    shippingEstimate: estimate,
    quotations: quotations.filter((q) => q.subjectId === id),
    audit: auditTrail,
  };
}

export async function adminUpdateGift(deps: Deps, id: string, input: unknown, actor: AdminActor) {
  const data = parse(adminUpdateGiftInput, input);
  const g = await deps.repos.giftOrders.getOrThrow(id, 'Gift order');
  if (g.version !== data.expectedVersion) throw badRequest('Gift order was modified by someone else. Reload and retry.');
  const changes: Partial<GiftOrder> = {};
  if (data.carrierCode !== undefined) changes.carrierCode = data.carrierCode || undefined;
  if (data.trackingNumber !== undefined) changes.trackingNumber = data.trackingNumber || undefined;
  const next = data.status ?? g.status;
  if (next !== g.status) {
    // Payment and quotation states are driven by their own workflows, never set by hand.
    if (['QUOTATION_SENT', 'PENDING_PAYMENT', 'PAID'].includes(next)) throw badRequest('This status is set automatically by quotations and payments');
    if (next === 'DISPATCHED' && !((changes.carrierCode ?? g.carrierCode) && (changes.trackingNumber ?? g.trackingNumber))) {
      throw badRequest('Enter the carrier and tracking number before dispatching');
    }
    if (next === 'CANCELLED') changes.cancelledReason = data.cancelledReason ?? 'Cancelled by RootsLocker';
    if (next === 'DISPATCHED') changes.dispatchedAt = deps.clock.now().toISOString();
    if (next === 'DELIVERED') changes.deliveredAt = deps.clock.now().toISOString();
  }
  const saved = await transitionGift(deps, g, next, changes);
  await audit(deps, actor, 'gift_order.updated', { type: 'GIFT_ORDER', id, userId: g.userId }, g, saved);
  const link = `/account/gifts/view/?id=${id}`;
  if (next !== g.status && next === 'DISPATCHED') {
    await notify(deps, g.userId, 'GIFT_DISPATCHED', { giftOrderNumber: g.giftOrderNumber, recipient: g.recipient.name, trackingNumber: saved.trackingNumber }, link);
  }
  if (next !== g.status && next === 'DELIVERED') {
    await notify(deps, g.userId, 'GIFT_DELIVERED', { giftOrderNumber: g.giftOrderNumber, recipient: g.recipient.name }, link);
    await subjectCompleted(deps, saved.orderId);
  }
  return withGiftNextAction(saved);
}
