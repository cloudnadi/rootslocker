import { z } from 'zod';
import {
  CURRENCIES,
  offerHoldEndsAt,
  QUOTATION_TRANSITIONS,
  SHIPMENT_STATUSES,
  SHOPPING_REQUEST_TRANSITIONS,
  WALK_IN_PAYMENT_LABELS,
  WALK_IN_PAYMENT_METHODS,
  assertTransition,
  calculateQuotation,
  BASE_CURRENCY,
  formatMoney,
  dutyCategoryFor,
  estimateCustomsDuty,
  toMajor,
  type CurrencyCode,
  type DutyEstimate,
  type PlatformConfig,
  type QuotationLine,
  type GiftOrder,
  type Order,
  type Payment,
  type Quotation,
  type QuotationSubject,
  type Shipment,
  type TransactionType,
} from '@rootslocker/shared';
import { addDays } from '../lib/clock';
import { AppError, badRequest } from '../lib/errors';
import { humanRef, newId } from '../lib/ids';
import { parse, requiredText, text } from '../lib/validation';
import { audit, buildAudit } from './audit';
import type { Actor, AdminActor, Deps } from './context';
import { notify } from './notifications';
import { markPaymentPaid, orderFromQuotation, startPaymentOrComplete } from './payments';
import { billingAddressOf, requireBillingAddress } from './profile';
import { wasSentToCustomer } from './quotation-pdf';
import { placeOrderWithOffer, previewOffer, withCredit, withOffer } from '../benefits';
import { resolveShipmentTerms, termsToShipmentChanges } from './shipment-terms';
import { transitionShipment } from './shipments';
import { transitionGift } from './gifts';
import { taxContextFor } from './tax-context';
import { markPriceAdjustmentsApplied, pendingPriceAdjustments } from './shopping';

const amount = z.number().int().nonnegative().max(1e11);

export const pricingInputSchema = z.object({
  productValueInr: amount.optional(),
  applyServiceFee: z.boolean().optional(),
  serviceFeeOverrideInr: amount.optional(),
  domesticShippingInr: amount.optional(),
  applyHandlingFee: z.boolean().optional(),
  applyPackagingFee: z.boolean().optional(),
  carrierCode: z.string().regex(/^[A-Z0-9_]{2,20}$/).optional(),
  repack: z.boolean().optional(),
  fragileProtectionItems: z.number().int().min(0).max(50).optional(),
  giftPreparation: z.boolean().optional(),
  localPickups: z.number().int().min(0).max(20).optional(),
  pickupCarrierInr: amount.optional(),
  storageFeeInr: amount.optional(),
  internationalShippingInr: amount.optional(),
  internationalShippingEstimated: z.boolean().optional(),
  applyShippingHandlingFee: z.boolean().optional(),
  taxes: z.array(z.object({ label: text(60), ratePct: z.number().min(0).max(100).optional(), amountInr: amount.optional() })).max(5).optional(),
  otherCharges: z.array(z.object({ label: text(80), amountInr: amount })).max(10).optional(),
  discountInr: amount.optional(),
});

export const createQuotationInput = z.object({
  subjectType: z.enum(['SHOPPING_REQUEST', 'SHIPMENT', 'GIFT_ORDER']),
  subjectId: z.string().min(1),
  pricing: pricingInputSchema,
  /** Ignored: quotations are always in INR. Accepted so older clients keep working. */
  displayCurrency: z.enum(CURRENCIES).optional(),
  notesToCustomer: text(2000).optional(),
  validDays: z.number().int().min(1).max(60).optional(),
  /** Admin-selected carrier/service for shipment quotations. */
  carrierCode: text(40).optional(),
  serviceLevel: text(40).optional(),
  estimatedDeliveryDays: z.object({ min: z.number().int().min(0), max: z.number().int().min(0) }).optional(),
  packageDimensions: z.object({ lengthCm: z.number().positive().max(300), widthCm: z.number().positive().max(300), heightCm: z.number().positive().max(300) }).optional(),
});

async function loadSubject(deps: Deps, type: 'SHOPPING_REQUEST' | 'SHIPMENT' | 'GIFT_ORDER', id: string) {
  if (type === 'GIFT_ORDER') {
    const g = await deps.repos.giftOrders.getOrThrow(id, 'Gift order');
    if (g.mode !== 'INTERNATIONAL') throw badRequest('Only international gift orders are quoted');
    return g;
  }
  return type === 'SHOPPING_REQUEST'
    ? deps.repos.shoppingRequests.getOrThrow(id, 'Shopping request')
    : deps.repos.shipments.getOrThrow(id, 'Shipment');
}

/** Personal Shopper product line wording: the shop prices include GST, as expected at quoting time. */
export const SHOPPER_PRODUCT_LABEL = 'Product price (incl. GST, as expected)';

/**
 * What the server adds to a quotation from its subject, never from the client: the Personal Shopper product
 * wording, and on a shipping quotation the price differences of the Personal Shopper items in it.
 */
async function subjectPricing(deps: Deps, type?: 'SHOPPING_REQUEST' | 'SHIPMENT' | 'GIFT_ORDER', id?: string, subject?: { userId: string; itemIds?: string[] }) {
  if (type === 'SHOPPING_REQUEST') return { extra: { productLabel: SHOPPER_PRODUCT_LABEL }, requestIds: [] as string[] };
  if (type === 'SHIPMENT' && id) {
    const s = (subject as Shipment | undefined) ?? (await deps.repos.shipments.getOrThrow(id, 'Shipment'));
    const pending = await pendingPriceAdjustments(deps, s);
    return { extra: pending.length ? { priceAdjustments: pending.map((p) => ({ label: p.label, amountInr: p.amountInr })) } : {}, requestIds: pending.map((p) => p.requestId) };
  }
  return { extra: {}, requestIds: [] as string[] };
}

/**
 * A shipment quotation's approximate destination duty: the packages' declared values by Ship Check category, the
 * international shipping on the quotation (for destinations that tax goods plus shipping) and the carrier's
 * "duties included" setting. Undefined when estimates are switched off or the destination has no duty rules.
 */
export async function shipmentDutyEstimate(deps: Deps, shipment: Shipment, config: PlatformConfig, lines: QuotationLine[], carrierCode?: string): Promise<DutyEstimate | undefined> {
  if (!config.customsDuty?.enabled) return undefined;
  const items = (await Promise.all(shipment.itemIds.map((id) => deps.repos.items.get(id)))).filter((i) => !!i);
  const contents = items.flatMap((i) => {
    const v = i.declaredValue;
    if (!v || !(v.amount > 0)) return [];
    const rate = v.currency === 'INR' ? 1 : config.exchangeRates[v.currency];
    if (!rate) return [];
    return [{ category: dutyCategoryFor(i.shipCheck?.category), valueInr: Math.round(toMajor(v.amount, v.currency) * rate * 100) }];
  });
  const shippingInr = lines.filter((l) => l.code === 'INTERNATIONAL_SHIPPING').reduce((sum, l) => sum + l.amount, 0);
  const code = carrierCode ?? shipment.carrierCode;
  const dutiesIncluded = !!code && !!config.carriers.find((c) => c.code === code)?.dutiesIncluded;
  const estimate = estimateCustomsDuty({ country: shipment.destinationAddress.country, contents, shippingInr, dutiesIncluded }, config.customsDuty, config.exchangeRates);
  return estimate.status === 'NO_RULE' ? undefined : estimate;
}

/** Preview totals without saving (used by the admin quotation builder). */
export async function previewQuotation(deps: Deps, input: unknown) {
  const data = parse(pricingInputSchema.extend({ subjectType: z.enum(['SHOPPING_REQUEST', 'SHIPMENT', 'GIFT_ORDER']).optional(), subjectId: z.string().min(1).optional() }), input);
  const { subjectType, subjectId, ...pricing } = data;
  const config = await deps.repos.config.get();
  const { extra } = await subjectPricing(deps, subjectType, subjectId);
  // With a subject, the preview charges GST as the quotation will: by the customer's location (tax adviser, Dec 2026).
  const subject = subjectType && subjectId ? await loadSubject(deps, subjectType, subjectId).catch(() => undefined) : undefined;
  const tax = subject ? await taxContextFor(deps, subject.userId, { subjectType, subjectId, ...(subjectType === 'GIFT_ORDER' ? { gift: subject as GiftOrder } : {}) }) : undefined;
  const result = calculateQuotation({ ...pricing, ...extra }, { config, ...(tax ? { tax } : {}) });
  const dutyEstimate = subjectType === 'SHIPMENT' && subject ? await shipmentDutyEstimate(deps, subject as Shipment, config, result.lines, pricing.carrierCode) : undefined;
  return { ...result, ...(dutyEstimate ? { dutyEstimate } : {}) };
}

export async function createQuotation(deps: Deps, input: unknown, actor: AdminActor) {
  const data = parse(createQuotationInput, input);
  const subject = await loadSubject(deps, data.subjectType, data.subjectId);
  await deps.repos.users.getOrThrow(subject.userId, 'Customer');
  const config = await deps.repos.config.get();
  // The forwarding & consolidation fee follows the carrier chosen for the shipment (data.carrierCode) unless the pricing names one.
  const { extra, requestIds } = await subjectPricing(deps, data.subjectType, data.subjectId, subject as { userId: string; itemIds?: string[] });
  const tax = await taxContextFor(deps, subject.userId, { subjectType: data.subjectType, subjectId: data.subjectId, ...(data.subjectType === 'GIFT_ORDER' ? { gift: subject as GiftOrder } : {}) });
  const { lines, totalInr } = calculateQuotation({ ...data.pricing, ...extra, carrierCode: data.pricing.carrierCode ?? data.carrierCode }, { config, tax });
  if (!lines.length) throw badRequest('Quotation has no charges');
  // Customers are always billed in INR; their own currency is only shown beside it as an approximation.
  const displayCurrency: CurrencyCode = BASE_CURRENCY;
  const converted = { amount: totalInr, rate: 1 };
  let shipmentTerms: Quotation['shipmentTerms'];
  if (data.subjectType === 'SHIPMENT') {
    if (data.carrierCode && !config.carriers.some((c) => c.code === data.carrierCode && c.enabled)) throw badRequest('Unknown or disabled carrier');
    shipmentTerms = await resolveShipmentTerms(deps, subject as Shipment, { carrierCode: data.carrierCode, serviceLevel: data.serviceLevel, estimatedDeliveryDays: data.estimatedDeliveryDays, packageDimensions: data.packageDimensions }, config);
  }
  const dutyEstimate = data.subjectType === 'SHIPMENT' && config.customsDuty?.showOnQuotations
    ? await shipmentDutyEstimate(deps, subject as Shipment, config, lines, data.pricing.carrierCode ?? data.carrierCode)
    : undefined;
  const now = deps.clock.now();
  const q: Quotation = {
    id: newId(),
    quotationNumber: humanRef('Q'),
    userId: subject.userId,
    subjectType: data.subjectType,
    subjectId: data.subjectId,
    status: 'DRAFT',
    baseCurrency: 'INR',
    lines,
    totalBase: totalInr,
    displayCurrency,
    exchangeRate: converted.rate,
    totalDisplay: converted.amount,
    ...(shipmentTerms ? { shipmentTerms } : {}),
    ...(dutyEstimate ? { dutyEstimate } : {}),
    validUntil: addDays(now, data.validDays ?? config.quotationValidityDays).toISOString(),
    notesToCustomer: data.notesToCustomer,
    ...(requestIds.length ? { priceAdjustmentRequestIds: requestIds } : {}),
    createdBy: actor.id,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    version: 1,
  };
  await deps.repos.quotations.create(q);
  if (data.subjectType === 'SHIPMENT' && (data.carrierCode || data.serviceLevel)) {
    const s = await deps.repos.shipments.getOrThrow(data.subjectId);
    if (data.carrierCode && !config.carriers.some((c) => c.code === data.carrierCode && c.enabled)) {
      throw badRequest('Unknown or disabled carrier');
    }
    await deps.repos.shipments.save({
      ...s,
      carrierCode: data.carrierCode ?? s.carrierCode,
      serviceLevel: data.serviceLevel ?? s.serviceLevel,
      estimatedDeliveryDays: data.estimatedDeliveryDays ?? s.estimatedDeliveryDays,
    });
  }
  await audit(deps, actor, 'quotation.created', { type: 'QUOTATION', id: q.id, userId: q.userId }, undefined, {
    subject: `${q.subjectType}:${q.subjectId}`,
    totalInr,
  });
  return q;
}

export async function sendQuotation(deps: Deps, id: string, actor: AdminActor) {
  const q = await deps.repos.quotations.getOrThrow(id, 'Quotation');
  assertTransition('Quotation', QUOTATION_TRANSITIONS, q.status, 'SENT');

  // Supersede any earlier open quotations for the same subject.
  const siblings = (await deps.repos.quotations.listAllByOwner(q.userId)).filter(
    (x) => x.subjectId === q.subjectId && x.id !== q.id && ['SENT', 'CHANGES_REQUESTED'].includes(x.status),
  );
  for (const s of siblings) await deps.repos.quotations.save({ ...s, status: 'SUPERSEDED' });

  if (q.subjectType === 'SHOPPING_REQUEST') {
    const sr = await deps.repos.shoppingRequests.getOrThrow(q.subjectId);
    if (sr.status !== 'CUSTOMER_APPROVAL_REQUIRED') {
      assertTransition('ShoppingRequest', SHOPPING_REQUEST_TRANSITIONS, sr.status, 'CUSTOMER_APPROVAL_REQUIRED');
    }
    await deps.repos.shoppingRequests.save({ ...sr, status: 'CUSTOMER_APPROVAL_REQUIRED', activeQuotationId: q.id });
  } else if (q.subjectType === 'GIFT_ORDER') {
    const g = await deps.repos.giftOrders.getOrThrow(q.subjectId);
    await transitionGift(deps, g, 'QUOTATION_SENT', { activeQuotationId: q.id });
  } else {
    const s = await deps.repos.shipments.getOrThrow(q.subjectId);
    await transitionShipment(deps, s, 'QUOTATION_PENDING', { activeQuotationId: q.id }, 'Shipping quotation sent');
  }
  const saved = await deps.repos.quotations.save({ ...q, status: 'SENT' });
  await audit(deps, actor, 'quotation.sent', { type: 'QUOTATION', id, userId: q.userId }, q, saved);
  await notify(
    deps,
    q.userId,
    'QUOTATION_READY',
    { quotationNumber: q.quotationNumber, total: formatMoney({ amount: q.totalDisplay, currency: q.displayCurrency }) },
    `/account/quotations/view/?id=${q.id}`,
  );
  return saved;
}

export async function cancelQuotation(deps: Deps, id: string, actor: AdminActor) {
  const q = await deps.repos.quotations.getOrThrow(id, 'Quotation');
  assertTransition('Quotation', QUOTATION_TRANSITIONS, q.status, 'CANCELLED');
  const saved = await deps.repos.quotations.save({ ...q, status: 'CANCELLED' });
  // A quotation already sent to the customer holds its subject in "awaiting the customer": put the subject back so staff can quote again.
  if (q.status === 'SENT' || q.status === 'CHANGES_REQUESTED') {
    if (q.subjectType === 'SHIPMENT') {
      const s = await deps.repos.shipments.getOrThrow(q.subjectId);
      if (s.status === 'QUOTATION_PENDING' && s.activeQuotationId === q.id) {
        await transitionShipment(deps, s, 'PREPARING', { activeQuotationId: undefined }, 'Quotation cancelled — shipment back to preparing');
      }
    } else if (q.subjectType === 'GIFT_ORDER') {
      const g = await deps.repos.giftOrders.getOrThrow(q.subjectId);
      if (g.status === 'QUOTATION_SENT' && g.activeQuotationId === q.id) await transitionGift(deps, g, 'QUOTATION_PENDING', { activeQuotationId: undefined });
    } else {
      const sr = await deps.repos.shoppingRequests.getOrThrow(q.subjectId);
      if (sr.status === 'CUSTOMER_APPROVAL_REQUIRED' && sr.activeQuotationId === q.id) await deps.repos.shoppingRequests.save({ ...sr, status: 'REVIEWING', activeQuotationId: undefined });
    }
  }
  await audit(deps, actor, 'quotation.cancelled', { type: 'QUOTATION', id, userId: q.userId }, q, saved);
  return saved;
}

function customerDutyEstimate(d: DutyEstimate): DutyEstimate {
  const { note: _note, confidence: _confidence, sourceUrl: _source, lastChecked: _checked, ...rest } = d;
  return rest;
}

/** Customer-visible quotation (drafts are never exposed). */
export async function getCustomerQuotation(deps: Deps, userId: string, id: string) {
  const q = await deps.repos.quotations.getOwned(id, userId, 'Quotation');
  if (q.status === 'DRAFT') throw new AppError(404, 'NOT_FOUND', 'Quotation not found');
  const expired = q.status === 'SENT' && q.validUntil && q.validUntil < deps.clock.now().toISOString();
  // The duty estimate's staff notes (confidence, sources, what to confirm) stay internal.
  const dutyEstimate = q.dutyEstimate ? customerDutyEstimate(q.dutyEstimate) : undefined;
  return { ...q, ...(dutyEstimate ? { dutyEstimate } : {}), status: expired ? ('EXPIRED' as const) : q.status };
}

/** Where payment stands for an approved quotation: its order and the latest payment attempt, if any. */
export interface QuotationPaymentState {
  orderId: string;
  orderNumber: string;
  orderStatus: Order['status'];
  /** What the customer pays for this order in INR paise: the quotation total less any offer applied at approval. */
  payableInr: number;
  /** The offer applied at approval, shown as a discount line under the quotation's own lines (BUG-020). */
  offer?: { label: string; discountInr: number };
  /** RootsLocker Credit used on the order. */
  creditInr?: number;
  latest?: Pick<Payment, 'id' | 'paymentId' | 'status' | 'failureReason' | 'amount'>;
  /** When the discount held by this unpaid order is released and the order cancelled, if it is not paid by then. */
  holdUntil?: string;
  /** Paying by bank transfer: the hold does not end the order while the transfer is awaited. */
  bankTransfer?: boolean;
  /** The customer can cancel this unpaid order to approve again with a different code (nothing paid or being processed). */
  canChangeOffer: boolean;
}

/**
 * A quotation for the customer's page, with where its payment stands once approved, so "Approved" is never mistaken for
 * "Paid": the order's status and the latest payment (which can be failed, or missing if it never started).
 */
export async function getCustomerQuotationDetail(deps: Deps, userId: string, id: string) {
  const q = await getCustomerQuotation(deps, userId, id);
  const payment = q.status === 'APPROVED' ? await quotationPaymentState(deps, q) : undefined;
  return payment ? { ...q, payment } : q;
}

/** The order made when this quotation was approved, and its latest payment attempt; undefined before approval. */
async function quotationPaymentState(deps: Deps, q: Quotation): Promise<QuotationPaymentState | undefined> {
  const order = (await deps.repos.orders.listAllByOwner(q.userId)).filter((o) => o.quotationId === q.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  if (!order) return undefined;
  const payments = (await deps.repos.payments.listAllByOwner(q.userId)).filter((p) => p.orderId === order.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const latest = payments[0];
  const config = await deps.repos.config.get();
  const holdUntil = offerHoldEndsAt(order, config.offerHoldHours);
  const canChangeOffer =
    order.status === 'PENDING_PAYMENT' &&
    !payments.some((p) => ['PAID', 'AUTHORIZED', 'REFUNDED', 'PARTIALLY_REFUNDED'].includes(p.status));
  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    orderStatus: order.status,
    payableInr: order.baseAmountInr,
    ...(order.offer && order.offer.status !== 'RELEASED' && order.offer.discountInr > 0 ? { offer: { label: order.offer.label, discountInr: order.offer.discountInr } } : {}),
    ...(order.credit && order.credit.status !== 'RELEASED' ? { creditInr: order.credit.amountInr } : {}),
    ...(latest ? { latest: { id: latest.id, paymentId: latest.paymentId, status: latest.status, failureReason: latest.failureReason, amount: latest.amount } } : {}),
    ...(holdUntil && order.status === 'PENDING_PAYMENT' ? { holdUntil } : {}),
    ...(latest?.provider === 'MANUAL' && latest.status === 'PENDING' ? { bankTransfer: true } : {}),
    canChangeOffer,
  };
}

/**
 * A quotation for staff, in any status (drafts and sent ones alike): every line as stored (the invoice's split, not the
 * customer's merged view), the full duty estimate with its staff notes, the customer, where payment stands once
 * approved, and the quotation's history (who created, sent, cancelled it and when). A sent quotation past its date
 * shows as EXPIRED, as the customer sees it.
 */
export async function getAdminQuotationDetail(deps: Deps, id: string) {
  const q = await deps.repos.quotations.getOrThrow(id, 'Quotation');
  const [user, payment, history] = await Promise.all([
    deps.repos.users.get(q.userId),
    q.status === 'APPROVED' ? quotationPaymentState(deps, q) : undefined,
    deps.repos.audit.forEntity('QUOTATION', q.id),
  ]);
  const expired = q.status === 'SENT' && q.validUntil && q.validUntil < deps.clock.now().toISOString();
  return {
    ...q,
    status: expired ? ('EXPIRED' as const) : q.status,
    customer: user ? { userId: user.id, fullName: user.fullName, email: user.email, lockerId: user.lockerId } : undefined,
    ...(payment ? { payment } : {}),
    /** Sent to the customer at some point, so its PDF can be downloaded. */
    wasSent: wasSentToCustomer(q, history),
    // Newest first from the store; shown oldest first, as a timeline.
    history: [...history].reverse(),
  };
}

export async function listCustomerQuotations(deps: Deps, userId: string) {
  const all = await deps.repos.quotations.listAllByOwner(userId);
  const now = deps.clock.now().toISOString();
  return all
    .filter((q) => q.status !== 'DRAFT')
    .map((q) => (q.status === 'SENT' && q.validUntil && q.validUntil < now ? { ...q, status: 'EXPIRED' as const } : q));
}

export const approveInput = z.object({
  /** Explicit confirmation — customers are never charged without it. */
  confirm: z.literal(true),
  acceptTerms: z.literal(true),
  expectedTotal: z.number().int(),
  expectedCurrency: z.enum(CURRENCIES),
  /** Discount code the customer entered, and the discount they were shown (checked again here). */
  offerCode: z.string().trim().max(40).optional(),
  expectedDiscountInr: z.number().int().nonnegative().optional(),
  /** RootsLocker Credit to use (paise, whole rupees). */
  creditInr: z.number().int().nonnegative().max(100_000_000).optional(),
});

/** The kind of order an approved quotation becomes. */
export const transactionTypeFor = (subject: QuotationSubject): TransactionType =>
  subject === 'SHOPPING_REQUEST' ? 'PERSONAL_SHOPPING' : subject === 'GIFT_ORDER' ? 'GIFT_HAMPER' : 'INTERNATIONAL_SHIPPING';

export async function approveQuotation(deps: Deps, userId: string, id: string, input: unknown, actor: Actor) {
  const data = parse(approveInput, input);
  const q = await getCustomerQuotation(deps, userId, id);
  if (q.status !== 'SENT') throw badRequest(q.status === 'EXPIRED' ? 'This quotation has expired. Please request a new one.' : 'This quotation can no longer be approved');
  // Guard against the amount/currency changing between display and approval.
  if (q.totalDisplay !== data.expectedTotal || q.displayCurrency !== data.expectedCurrency) {
    throw new AppError(409, 'QUOTATION_CHANGED', 'The quotation total changed. Please review it again.');
  }
  await requireBillingAddress(deps, userId);
  return placeApprovedOrder(deps, q, { code: data.offerCode, expectedDiscountInr: data.expectedDiscountInr, creditInr: data.creditInr }, actor);
}

/**
 * Turns an open quotation into an approved one with its order, moves what it is for on to "awaiting payment" and starts
 * the payment. Shared by the customer's own approval and staff approving for them; the caller has checked it may be approved.
 */
async function placeApprovedOrder(
  deps: Deps,
  q: Quotation,
  offers: { code?: string; expectedDiscountInr?: number; creditInr?: number; noOffers?: boolean },
  actor: Actor,
  onBehalf?: { audit: Record<string, unknown>; providerCode?: string },
) {
  const { id, userId } = q;
  const customer = await deps.repos.users.getOrThrow(userId);
  const approvedAt = deps.clock.now().toISOString();
  const transactionType = transactionTypeFor(q.subjectType);

  // Approval, the order and any offer use are written together: all or nothing.
  const { order, quotation: saved } = await placeOrderWithOffer(
    deps,
    { userId, orderType: transactionType, subjectId: q.subjectId, lines: q.lines, destination: customer.country, holdEndsBy: q.validUntil, tax: await taxContextFor(deps, userId, { subjectType: q.subjectType, subjectId: q.subjectId }) },
    offers,
    (offer, credit) => {
      const approved = deps.repos.quotations.saveOp({ ...q, status: 'APPROVED', approvedAt }, approvedAt);
      const o = withCredit(withOffer(orderFromQuotation(deps, { userId, transactionType, quotation: approved.entity }), offer), credit.draft, credit.earnableInr);
      return { result: { order: o, quotation: approved.entity }, ops: [approved.op, deps.repos.orders.createOp(o)] };
    },
  );

  if (q.subjectType === 'SHOPPING_REQUEST') {
    const sr = await deps.repos.shoppingRequests.getOrThrow(q.subjectId);
    // Already APPROVED only when staff moved it by hand and then approve for the customer (see openQuotationForStaff).
    if (!(onBehalf && sr.status === 'APPROVED')) assertTransition('ShoppingRequest', SHOPPING_REQUEST_TRANSITIONS, sr.status, 'APPROVED');
    await deps.repos.shoppingRequests.save({ ...sr, status: 'APPROVED', orderId: order.id });
  } else if (q.subjectType === 'GIFT_ORDER') {
    const g = await deps.repos.giftOrders.getOrThrow(q.subjectId);
    await transitionGift(deps, g, 'PENDING_PAYMENT', { orderId: order.id });
  } else {
    const s = await deps.repos.shipments.getOrThrow(q.subjectId);
    // What the customer accepted (carrier, service, transit time, package size) goes onto the shipment now.
    const terms = await resolveShipmentTerms(deps, s, q.shipmentTerms);
    const changes = termsToShipmentChanges(s, terms);
    if (onBehalf && s.status !== 'QUOTATION_PENDING') {
      // Staff already moved it on by hand: it keeps its status and whatever carrier details were set since, and gains its order.
      const { carrierCode = changes.carrierCode, serviceLevel = changes.serviceLevel, estimatedDeliveryDays = changes.estimatedDeliveryDays } = s;
      await deps.repos.shipments.save({ ...s, ...changes, carrierCode, serviceLevel, estimatedDeliveryDays, orderId: order.id });
    } else {
      await transitionShipment(deps, s, 'PAYMENT_PENDING', { orderId: order.id, ...changes }, 'Quotation approved — awaiting payment');
    }
    // The Personal Shopper price differences on this final bill are now billed.
    if (q.priceAdjustmentRequestIds?.length) await markPriceAdjustmentsApplied(deps, q.priceAdjustmentRequestIds, q.id);
  }
  // Started after the subject has moved on, so an order an offer made free can be marked paid straight away.
  const payment = await startPaymentOrComplete(deps, order, customer.email, actor, onBehalf?.providerCode);
  await deps.repos.audit.add(buildAudit(deps, actor, onBehalf ? 'quotation.approved_on_behalf' : 'quotation.approved', { type: 'QUOTATION', id, userId }, q, onBehalf ? { ...saved, ...onBehalf.audit } : saved));
  return { quotation: saved, order, payment };
}

/** How the money arrives when staff approve for a customer. */
export const ON_BEHALF_PAYMENTS = ['RECEIVED', 'BANK_TRANSFER', 'ONLINE'] as const;

const onBehalfOffers = {
  /** Discount code the customer asked to use. */
  offerCode: z.string().trim().max(40).optional(),
  /** False: full price, without even an automatic offer, because that is what the customer agreed to or paid. */
  applyOffers: z.boolean().default(true),
};

export const approvalPreviewInput = z.object(onBehalfOffers);

export const approveOnBehalfInput = z.object({
  ...onBehalfOffers,
  /** Staff confirm the customer agreed to this quotation. */
  confirm: z.literal(true),
  /** How the customer agreed ("paid by UPI and confirmed on WhatsApp"); kept in the audit log. */
  reason: requiredText(500),
  /** What the staff member was shown: refused if the quotation or its discount changed since. */
  expectedTotal: z.number().int(),
  expectedDiscountInr: z.number().int().nonnegative(),
  /** RECEIVED: the money is in, record it now. BANK_TRANSFER: finance records it when it arrives. ONLINE: the customer pays on the website. */
  payment: z.enum(ON_BEHALF_PAYMENTS),
  method: z.enum(WALK_IN_PAYMENT_METHODS).optional(),
  reference: text(80).optional(),
}).refine((d) => d.payment !== 'RECEIVED' || d.method, { path: ['method'], message: 'Choose how the customer paid' });

/** Statuses a record can have when its sent quotation was never approved: still waiting, or moved on by hand since. */
const APPROVABLE_ON_BEHALF: Record<'SHOPPING_REQUEST' | 'SHIPMENT' | 'GIFT_ORDER', readonly string[]> = {
  SHOPPING_REQUEST: ['CUSTOMER_APPROVAL_REQUIRED', 'APPROVED'],
  SHIPMENT: SHIPMENT_STATUSES.filter((s) => !['CONSOLIDATION_REQUESTED', 'PREPARING', 'CANCELLED'].includes(s)),
  GIFT_ORDER: ['QUOTATION_SENT'],
};

/**
 * A quotation staff may approve for the customer: sent and not yet answered. One past its valid-until date is allowed,
 * because a customer often pays in time and staff only record it later. So is one whose shipment or request staff
 * already moved on by hand (for example set to Paid when the money came in): it still has no order, payment or invoice.
 */
async function openQuotationForStaff(deps: Deps, id: string) {
  const q = await deps.repos.quotations.getOrThrow(id, 'Quotation');
  if (q.status !== 'SENT') throw badRequest(`Only a quotation waiting for the customer can be approved for them. This one is ${q.status.toLowerCase().replace(/_/g, ' ')}.`);
  // Checked before anything is written: a record cancelled or moved on meanwhile could not follow the approval.
  if (q.subjectType === 'STORE_ORDER') throw badRequest('Shop orders are not quoted');
  const subject = await loadSubject(deps, q.subjectType, q.subjectId);
  if (!APPROVABLE_ON_BEHALF[q.subjectType].includes(subject.status)) throw badRequest(`What this quotation is for is ${subject.status.toLowerCase().replace(/_/g, ' ')}, so it cannot be approved.`);
  // Never billed twice: a live order for the same record means it was approved another way.
  const billed = (await deps.repos.orders.listAllByOwner(q.userId)).find((o) => o.subjectType === q.subjectType && o.subjectId === q.subjectId && o.status !== 'CANCELLED');
  if (billed) throw badRequest(`Order ${billed.orderNumber} was already made for this, so approving would bill the customer twice.`);
  return q;
}

/** What the order would come to if staff approved now, with the offer the customer would get. Changes nothing. */
export async function previewApprovalOnBehalf(deps: Deps, id: string, input: unknown) {
  const data = parse(approvalPreviewInput, input ?? {});
  const q = await openQuotationForStaff(deps, id);
  const customer = await deps.repos.users.getOrThrow(q.userId, 'Customer');
  const tax = await taxContextFor(deps, q.userId, { subjectType: q.subjectType, subjectId: q.subjectId });
  const offer = await previewOffer(deps, { userId: q.userId, orderType: transactionTypeFor(q.subjectType), subjectId: q.subjectId, lines: q.lines, destination: customer.country, tax }, data.offerCode, !data.applyOffers);
  return { ...offer, hasBillingAddress: !!billingAddressOf(await deps.repos.addresses.listAllByOwner(q.userId)) };
}

/**
 * Staff approve a sent quotation for a customer who agreed, or already paid, outside the website. It makes the same
 * order as the customer's own approval, never uses their RootsLocker Credit, tells the customer, and is audited as
 * `quotation.approved_on_behalf` with the reason. `canRecordPayment`: whether this person may record money (payments:write).
 */
export async function approveQuotationOnBehalf(deps: Deps, id: string, input: unknown, actor: AdminActor, canRecordPayment: boolean) {
  const data = parse(approveOnBehalfInput, input);
  if (data.payment === 'RECEIVED' && !canRecordPayment) {
    throw new AppError(403, 'FORBIDDEN', 'Only Finance or a Super Admin can record a payment. Approve it as awaiting the transfer and Finance will record it.');
  }
  const q = await openQuotationForStaff(deps, id);
  if (q.totalDisplay !== data.expectedTotal) throw new AppError(409, 'QUOTATION_CHANGED', 'The quotation total changed. Please review it again.');
  if (!billingAddressOf(await deps.repos.addresses.listAllByOwner(q.userId))) {
    throw new AppError(400, 'BILLING_ADDRESS_REQUIRED', 'This customer has no billing address, which the invoice needs. Add it on the customer page first.');
  }
  const { reason, payment: how, method, reference } = data;
  const result = await placeApprovedOrder(
    deps,
    q,
    { code: data.offerCode, expectedDiscountInr: data.expectedDiscountInr, noOffers: !data.applyOffers },
    actor,
    { audit: { reason, payment: how, ...(how === 'RECEIVED' ? { method, reference } : {}) }, providerCode: how === 'ONLINE' ? undefined : 'MANUAL' },
  );
  const paid = result.payment.status === 'PAID'; // an offer made it free
  await notify(
    deps,
    q.userId,
    'QUOTATION_APPROVED_BY_STAFF',
    {
      quotationNumber: q.quotationNumber,
      total: formatMoney(result.order.amount),
      next: paid ? 'There is nothing to pay.' : how === 'RECEIVED' ? 'We have your payment, thank you.' : how === 'BANK_TRANSFER' ? 'We will confirm your payment as soon as we receive it.' : 'You can pay now from Payments in your account.',
    },
    `/account/quotations/view/?id=${q.id}`,
  );
  if (how !== 'RECEIVED' || paid) return result;
  const providerReference = [WALK_IN_PAYMENT_LABELS[method!], reference].filter(Boolean).join(' ');
  return { ...result, payment: await markPaymentPaid(deps, result.payment, { providerReference }, actor) };
}

export async function requestQuotationChanges(deps: Deps, userId: string, id: string, input: unknown, actor: Actor) {
  const data = parse(z.object({ message: text(2000).pipe(z.string().min(3)) }), input);
  const q = await getCustomerQuotation(deps, userId, id);
  if (q.status !== 'SENT') throw badRequest('Changes can only be requested on an open quotation');
  const saved = await deps.repos.quotations.save({ ...q, status: 'CHANGES_REQUESTED', changeRequest: data.message });
  if (q.subjectType === 'SHOPPING_REQUEST') {
    const sr = await deps.repos.shoppingRequests.getOrThrow(q.subjectId);
    await deps.repos.shoppingRequests.save({ ...sr, status: 'REVIEWING' });
  } else if (q.subjectType === 'GIFT_ORDER') {
    const g = await deps.repos.giftOrders.getOrThrow(q.subjectId);
    await transitionGift(deps, g, 'QUOTATION_PENDING');
  } else {
    const s = await deps.repos.shipments.getOrThrow(q.subjectId);
    await transitionShipment(deps, s, 'PREPARING', {}, 'Customer requested changes to the quotation');
  }
  await audit(deps, actor, 'quotation.changes_requested', { type: 'QUOTATION', id, userId }, q, saved);
  return saved;
}
