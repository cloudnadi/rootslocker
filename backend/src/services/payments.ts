import { z } from 'zod';
import {
  checkRestrictions,
  formatMoney,
  type Order,
  type Payment,
  type Quotation,
  type QuotationLine,
  type Refund,
  type TransactionType,
} from '@rootslocker/shared';
import { badRequest, unauthorized } from '../lib/errors';
import type { RazorpayPaymentProvider } from '../integrations/razorpay';
import { humanRef, newId } from '../lib/ids';
import { logger } from '../lib/logger';
import { parse, requiredText, text } from '../lib/validation';
import { audit } from './audit';
import { SYSTEM_ACTOR, type Actor, type AdminActor, type Deps } from './context';
import { notify } from './notifications';
import { getActiveProfile, requireBillingAddress, requireShippingAddress } from './profile';
import { transitionShipment } from './shipments';
import { onGiftPaid } from './gifts';
import { invoiceStates, tryIssueInvoice } from './invoices';
import { WALK_IN_PAYMENT_PREFIX, handleWalkInWebhook } from './walk-in-quotes';
import { RECEIPT_STATUSES } from './receipts';
import { completeIfDone } from './rewards-hooks';
import { benefitsPaid, benefitsRefunded, placeOrderWithOffer, withCredit, withOffer } from '../benefits';

/** Shown on a payment whose gateway call failed: the customer can try again from Payments. */
export const PAYMENT_START_FAILED = 'We could not start the payment. Please try again in a moment.';

/**
 * Starts the payment for an order. The payment record is written first, as FAILED, and only becomes PENDING (with its
 * checkout or instructions) once the provider has answered. So if the provider fails or times out, the customer still
 * has a payment under Payments with the reason and a "Try again" button, instead of an approved order with no payment.
 * `retry` reuses a payment that never started rather than adding another one.
 * `providerCode` forces a provider (staff recovery: MANUAL for a bank transfer) instead of the usual choice.
 */
export async function startPayment(deps: Deps, order: Order, customerEmail: string, retry?: Payment, providerCode?: string): Promise<Payment> {
  const now = deps.clock.now().toISOString();
  const draft: Payment = retry
    ? await deps.repos.payments.save({ ...retry, status: 'FAILED', failureReason: PAYMENT_START_FAILED, nextAction: { type: 'NONE' } }, now)
    : await deps.repos.payments.create({
        id: newId(),
        paymentId: humanRef('PAY'),
        userId: order.userId,
        orderId: order.id,
        amount: order.amount,
        status: 'FAILED',
        provider: 'NONE',
        failureReason: PAYMENT_START_FAILED,
        nextAction: { type: 'NONE' },
        refundedAmount: 0,
        createdAt: now,
        updatedAt: now,
        version: 1,
      });
  let provider;
  let result;
  try {
    // `providerCode` lets staff choose the provider (e.g. MANUAL for a bank transfer); otherwise the usual choice.
    provider = providerCode ? deps.payments.get(providerCode) : await deps.payments.forCurrency(order.amount.currency);
    result = await provider.createPayment({
      paymentId: draft.id,
      orderNumber: order.orderNumber,
      amount: order.amount,
      customerEmail,
      description: `RootsLocker order ${order.orderNumber}`,
      returnUrl: `${deps.settings.appUrl}/account/payments`,
    });
  } catch (err) {
    logger.error('payment could not be started', { paymentId: draft.id, orderId: order.id, provider: provider?.code, err });
    await audit(deps, SYSTEM_ACTOR, 'payment.start_failed', { type: 'PAYMENT', id: draft.id, userId: order.userId }, undefined, { provider: provider?.code, reason: (err as Error).message });
    return draft;
  }
  return deps.repos.payments.save({
    ...draft,
    status: result.status,
    provider: provider.code,
    providerReference: result.providerReference,
    nextAction: result.nextAction,
    failureReason: undefined,
  }, deps.clock.now().toISOString());
}

/** A payment the gateway never started (FAILED before any checkout existed): retried in place, not duplicated. */
const neverStarted = (p: Payment) => p.status === 'FAILED' && !p.providerReference && !p.providerPaymentId;

/** The order for an approved quotation, at the quotation's full price (an offer is taken off with `withOffer`). Not saved. */
export function orderFromQuotation(deps: Deps, params: { userId: string; transactionType: TransactionType; quotation: Quotation }): Order {
  const q = params.quotation;
  const now = deps.clock.now().toISOString();
  return {
    id: newId(),
    orderNumber: humanRef('ORD'),
    userId: params.userId,
    transactionType: params.transactionType,
    status: 'PENDING_PAYMENT',
    quotationId: q.id,
    subjectType: q.subjectType,
    subjectId: q.subjectId,
    // Currency and amount are locked from the approved quotation.
    amount: { amount: q.totalDisplay, currency: q.displayCurrency },
    baseAmountInr: q.totalBase,
    exchangeRate: q.exchangeRate,
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
}

/**
 * Starts the payment for a new order, or, when an offer has brought the amount to zero, records it as paid at once
 * with no payment gateway (Razorpay cannot take a zero amount). Either way the order moves on exactly as if paid.
 * `providerCode` forces a provider, as for `startPayment`.
 */
export async function startPaymentOrComplete(deps: Deps, order: Order, customerEmail: string, actor: Actor, providerCode?: string): Promise<Payment> {
  if (order.amount.amount > 0) return startPayment(deps, order, customerEmail, undefined, providerCode);
  const now = deps.clock.now().toISOString();
  const payment: Payment = {
    id: newId(),
    paymentId: humanRef('PAY'),
    userId: order.userId,
    orderId: order.id,
    amount: order.amount,
    status: 'PENDING',
    provider: 'BENEFITS',
    nextAction: { type: 'NONE' },
    refundedAmount: 0,
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
  await deps.repos.payments.create(payment);
  return markPaymentPaid(deps, payment, {}, actor);
}

export async function retryPayment(deps: Deps, userId: string, input: unknown) {
  const { orderId } = parse(z.object({ orderId: z.string().min(1) }), input);
  const order = await deps.repos.orders.getOwned(orderId, userId, 'Order');
  if (order.status !== 'PENDING_PAYMENT') throw badRequest('This order does not need payment');
  const payments = (await deps.repos.payments.listAllByOwner(userId)).filter((p) => p.orderId === orderId);
  const open = payments.find((p) => ['PENDING', 'AUTHORIZED'].includes(p.status));
  if (open) return open;
  const profile = await deps.repos.users.getOrThrow(userId);
  const unstarted = payments.filter(neverStarted).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  return startPayment(deps, order, profile.email, unstarted);
}

/** Whether this payment can be moved to online (Razorpay) checkout: still pending on the manual fallback, and Razorpay is ready for its currency. */
async function onlineAvailable(deps: Deps, p: Payment, razorpayReady: boolean) {
  if (p.status !== 'PENDING' || p.provider === 'RAZORPAY') return false;
  const razorpay = deps.payments.find<RazorpayPaymentProvider>('RAZORPAY');
  return razorpayReady && !!razorpay?.supports(p.amount.currency);
}

/**
 * "Pay online instead": a payment that was created on the manual fallback (Razorpay was not set up yet) is moved to
 * Razorpay Checkout. Same payment, same amount and currency: a Razorpay order is created for it and the payment keeps its
 * number, so the quotation, order and invoice links stay as they are. Only for a payment that is still pending and
 * unpaid; once finance records a bank transfer the payment is Paid and cannot be switched.
 */
export async function switchToOnlinePayment(deps: Deps, userId: string, paymentId: string) {
  const payment = await deps.repos.payments.getOwned(paymentId, userId, 'Payment');
  if (payment.provider === 'RAZORPAY' && payment.status === 'PENDING' && payment.nextAction?.type === 'CHECKOUT') return payment; // already switched
  if (payment.status !== 'PENDING') throw badRequest(`This payment is already ${payment.status.toLowerCase()}`);
  const order = await deps.repos.orders.getOwned(payment.orderId, userId, 'Order');
  if (order.status !== 'PENDING_PAYMENT') throw badRequest('This order does not need payment');
  const razorpay = deps.payments.find<RazorpayPaymentProvider>('RAZORPAY');
  if (!razorpay || !razorpay.supports(payment.amount.currency) || !(await razorpay.isReady())) {
    throw badRequest('Online payment is not available for this payment yet. Our finance team will send you payment instructions.');
  }
  const profile = await deps.repos.users.getOrThrow(userId, 'Profile');
  const result = await razorpay.createPayment({
    paymentId: payment.id,
    orderNumber: order.orderNumber,
    amount: payment.amount,
    customerEmail: profile.email,
    description: `RootsLocker order ${order.orderNumber}`,
    returnUrl: `${deps.settings.appUrl}/account/payments`,
  });
  const saved = await deps.repos.payments.save({ ...payment, provider: 'RAZORPAY', providerReference: result.providerReference, nextAction: result.nextAction, failureReason: undefined });
  await audit(deps, { type: 'CUSTOMER', id: userId }, 'payment.switched_to_online', { type: 'PAYMENT', id: payment.id, userId }, { provider: payment.provider }, { provider: saved.provider, providerReference: saved.providerReference });
  return saved;
}

export async function listCustomerPayments(deps: Deps, userId: string) {
  const payments = await deps.repos.payments.listAllByOwner(userId);
  const [orders, quotations, shipments, requests, invoices] = await Promise.all([
    deps.repos.orders.listAllByOwner(userId),
    deps.repos.quotations.listAllByOwner(userId),
    deps.repos.shipments.listAllByOwner(userId),
    deps.repos.shoppingRequests.listAllByOwner(userId),
    invoiceStates(deps, userId, payments.filter((p) => (RECEIPT_STATUSES as readonly string[]).includes(p.status)).map((p) => p.id)),
  ]);
  const razorpayReady = (await deps.payments.find<RazorpayPaymentProvider>('RAZORPAY')?.isReady()) ?? false;
  const byId = new Map(orders.map((o) => [o.id, o]));
  const quote = new Map(quotations.map((q) => [q.id, q]));
  const ship = new Map(shipments.map((s) => [s.id, s]));
  const req = new Map(requests.map((r) => [r.id, r]));
  const online = new Map(await Promise.all(payments.map(async (p) => [p.id, await onlineAvailable(deps, p, razorpayReady)] as const)));
  return payments.map((p) => {
    const o = byId.get(p.orderId);
    // The records this payment is for, so the customer can open each one: the quotation (Q-…) and the shipment (SH-…) or shopping request.
    const q = o?.quotationId ? quote.get(o.quotationId) : undefined;
    const s = o?.subjectType === 'SHIPMENT' && o.subjectId ? ship.get(o.subjectId) : undefined;
    const r = o?.subjectType === 'SHOPPING_REQUEST' && o.subjectId ? req.get(o.subjectId) : undefined;
    return {
      ...p,
      order: o && { id: o.id, orderNumber: o.orderNumber, transactionType: o.transactionType, status: o.status, quotationId: o.quotationId, subjectType: o.subjectType, subjectId: o.subjectId },
      related: {
        ...(q ? { quotation: { id: q.id, number: q.quotationNumber } } : {}),
        ...(s ? { shipment: { id: s.id, number: s.shipmentNumber } } : {}),
        ...(r ? { shoppingRequest: { id: r.id, number: r.requestNumber } } : {}),
      },
      ...(invoices.get(p.id) ? { invoice: invoices.get(p.id) } : {}),
      /** True when the "Pay online instead" button should be offered. */
      canPayOnline: online.get(p.id) ?? false,
    };
  });
}

// ---------------------------------------------------------------------------
// RootsLocker store checkout (curated products → delivered into the customer's locker)
// ---------------------------------------------------------------------------

export const storeOrderInput = z.object({
  items: z.array(z.object({ productId: z.string().min(1), quantity: z.number().int().min(1).max(50) })).min(1).max(30),
  acknowledgeWarnings: z.boolean().default(false),
  confirm: z.literal(true),
  /** Discount code the customer entered, and the discount they were shown (checked again here). */
  offerCode: z.string().trim().max(40).optional(),
  expectedDiscountInr: z.number().int().nonnegative().optional(),
  /** RootsLocker Credit to use (paise, whole rupees). */
  creditInr: z.number().int().nonnegative().max(100_000_000).optional(),
});

/** Shop order lines as charges, for offers: each product line is a PRODUCT charge. */
export const storeOrderLines = (items: { unitPriceInr: number; quantity: number }[]): Pick<QuotationLine, 'code' | 'amount'>[] =>
  items.map((i) => ({ code: 'PRODUCT', amount: i.unitPriceInr * i.quantity }));

export async function createStoreOrder(deps: Deps, userId: string, input: unknown, actor: Actor) {
  const data = parse(storeOrderInput, input);
  const profile = await getActiveProfile(deps, userId);
  await requireBillingAddress(deps, userId);
  await requireShippingAddress(deps, userId);
  const config = await deps.repos.config.get();
  let totalInr = 0;
  const items = [];
  const warnings = new Set<string>();
  for (const line of data.items) {
    const p = await deps.repos.products.get(line.productId);
    if (!p || p.status !== 'PUBLISHED') throw badRequest('A product in your cart is no longer available');
    if (p.stock < line.quantity) throw badRequest(`Only ${p.stock} of "${p.name}" left in stock`);
    const check = checkRestrictions({
      flags: p.restrictionFlags,
      eligibility: p.shippingEligibility,
      destinationCountry: profile.country,
      allowedCountries: p.allowedCountries,
      countryRestrictions: config.countryRestrictions,
    });
    if (!check.canProceed) throw badRequest(`"${p.name}" cannot be shipped to your country`);
    check.warningKeys.forEach((w) => warnings.add(w));
    totalInr += p.priceInr * line.quantity;
    items.push({ productId: p.id, description: p.name, quantity: line.quantity, unitPriceInr: p.priceInr, ...(p.hsnCode ? { hsnCode: p.hsnCode } : {}) });
  }
  if (warnings.size && !data.acknowledgeWarnings) {
    return { requiresAcknowledgement: true, warningKeys: [...warnings] };
  }
  // Customers are billed in INR; their own currency is only shown beside it as an approximation.
  const converted = { amount: totalInr, rate: 1 };
  const currency = 'INR' as const;
  const now = deps.clock.now().toISOString();
  const fullPrice: Order = {
    id: newId(),
    orderNumber: humanRef('ORD'),
    userId,
    transactionType: 'STORE_ORDER',
    status: 'PENDING_PAYMENT',
    amount: { amount: converted.amount, currency },
    baseAmountInr: totalInr,
    exchangeRate: converted.rate,
    items,
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
  const { order } = await placeOrderWithOffer(
    deps,
    { userId, orderType: 'STORE_ORDER', lines: storeOrderLines(items), destination: profile.country },
    { code: data.offerCode, expectedDiscountInr: data.expectedDiscountInr, creditInr: data.creditInr },
    (offer, credit) => {
      const o = withCredit(withOffer(fullPrice, offer), credit.draft, credit.earnableInr);
      return { result: { order: o }, ops: [deps.repos.orders.createOp(o)] };
    },
  );
  const payment = await startPaymentOrComplete(deps, order, profile.email, actor);
  await audit(deps, actor, 'store_order.created', { type: 'ORDER', id: order.id, userId }, undefined, { totalInr, items: items.length, ...(order.offer ? { offer: order.offer.code ?? order.offer.name, discountInr: order.offer.discountInr } : {}) });
  return { order, payment };
}

// ---------------------------------------------------------------------------
// Admin: record payments & refunds
// ---------------------------------------------------------------------------

export const recordPaymentInput = z.object({
  status: z.enum(['PAID', 'FAILED', 'AUTHORIZED']),
  providerReference: text(120).optional(),
  failureReason: text(500).optional(),
});

export async function recordPayment(deps: Deps, id: string, input: unknown, actor: AdminActor) {
  const data = parse(recordPaymentInput, input);
  const payment = await deps.repos.payments.getOrThrow(id, 'Payment');
  if (!['PENDING', 'AUTHORIZED'].includes(payment.status)) throw badRequest(`Payment is already ${payment.status}`);
  if (data.status === 'PAID') return markPaymentPaid(deps, payment, { providerReference: data.providerReference }, actor);
  const saved = await deps.repos.payments.save({
    ...payment,
    status: data.status,
    providerReference: data.providerReference ?? payment.providerReference,
    failureReason: data.status === 'FAILED' ? data.failureReason : undefined,
  });
  await audit(deps, actor, `payment.${data.status.toLowerCase()}`, { type: 'PAYMENT', id, userId: payment.userId }, payment, saved);
  return saved;
}

/**
 * The single place a payment becomes PAID — used by finance (manual), Razorpay checkout and the
 * Razorpay webhook. Marks the order paid and advances whatever was paid for.
 */
export async function markPaymentPaid(
  deps: Deps,
  payment: Payment,
  refs: { providerReference?: string; providerPaymentId?: string },
  actor: Actor,
) {
  const now = deps.clock.now().toISOString();
  const order = await deps.repos.orders.getOrThrow(payment.orderId, 'Order');
  // The order was cancelled while this payment was still open (its discount hold ended, the customer changed the code,
  // or cancelled the gift). The money is in, so the payment is recorded and refunded in full; the order stays cancelled.
  if (order.status === 'CANCELLED') return refundPaymentOnCancelledOrder(deps, payment, order, refs, actor);
  const saved = await deps.repos.payments.save({
    ...payment,
    status: 'PAID',
    providerReference: refs.providerReference ?? payment.providerReference,
    providerPaymentId: refs.providerPaymentId ?? payment.providerPaymentId,
    failureReason: undefined,
    paidAt: now,
    nextAction: { type: 'NONE' },
  });
  await audit(deps, actor, 'payment.paid', { type: 'PAYMENT', id: payment.id, userId: payment.userId }, payment, saved);

  await deps.repos.orders.save({ ...order, status: 'PAID' });
  // The offer use held by this order is now spent (no-op when there is none, or it was already settled).
  await benefitsPaid(deps, order.id, actor);
  await completeIfDone(deps, order.id);
  if (order.subjectType === 'SHIPMENT' && order.subjectId) {
    const s = await deps.repos.shipments.getOrThrow(order.subjectId);
    // Only a shipment still waiting for this payment moves to PAID. One the team already moved on (packed, shipped,
    // even delivered before the money came in) keeps its status: the payment is still recorded, invoiced and confirmed.
    if (s.status === 'PAYMENT_PENDING') await transitionShipment(deps, s, 'PAID', {}, 'Payment received — preparing your consolidated parcel');
  }
  if (order.subjectType === 'GIFT_ORDER' && order.subjectId) await onGiftPaid(deps, order.subjectId);
  await tryIssueInvoice(deps, saved);
  await notify(
    deps,
    payment.userId,
    'PAYMENT_SUCCESSFUL',
    { amount: formatMoney(payment.amount), orderNumber: order.orderNumber },
    '/account/payments/',
  );
  return saved;
}

// ---------------------------------------------------------------------------
// Razorpay: checkout confirmation (browser) and webhook (server-to-server)
// ---------------------------------------------------------------------------

const GATEWAY_ACTOR: Actor = { type: 'SYSTEM', id: 'razorpay' };

export const razorpayConfirmInput = z.object({
  razorpay_order_id: z.string().regex(/^order_[A-Za-z0-9]{6,40}$/),
  razorpay_payment_id: z.string().regex(/^pay_[A-Za-z0-9]{6,40}$/),
  razorpay_signature: z.string().regex(/^[a-f0-9]{64}$/),
});

/** Called by the browser after Razorpay Checkout succeeds. Trusts nothing but the signature. */
export async function confirmRazorpayPayment(deps: Deps, userId: string, paymentId: string, input: unknown) {
  const data = parse(razorpayConfirmInput, input);
  const payment = await deps.repos.payments.getOwned(paymentId, userId, 'Payment');
  if (payment.provider !== 'RAZORPAY') throw badRequest('This payment is not a Razorpay payment');
  if (payment.status === 'PAID') return payment; // the webhook may have arrived first
  if (!['PENDING', 'AUTHORIZED', 'FAILED'].includes(payment.status)) throw badRequest(`Payment is already ${payment.status}`);
  if (data.razorpay_order_id !== payment.providerReference) throw badRequest('This checkout does not belong to this payment');
  const provider = deps.payments.find<RazorpayPaymentProvider>('RAZORPAY');
  if (!provider || !(await provider.verifyCheckout(data))) throw badRequest('Payment verification failed. If you were charged, it will be confirmed automatically or refunded.');
  return markPaymentPaid(deps, payment, { providerReference: data.razorpay_order_id, providerPaymentId: data.razorpay_payment_id }, GATEWAY_ACTOR);
}

/**
 * Handles a signed provider webhook. Idempotent: Razorpay retries deliveries and sends both
 * payment.captured and order.paid for the same payment.
 */
export async function handlePaymentWebhook(deps: Deps, providerCode: string, headers: Record<string, string | undefined>, rawBody: string | undefined) {
  const provider = deps.payments.find(providerCode);
  if (!provider?.parseWebhook || !rawBody) throw badRequest('Unsupported webhook');
  let event;
  try {
    event = await provider.parseWebhook(headers, rawBody);
  } catch {
    throw unauthorized('Invalid webhook signature');
  }
  if (!event) return { received: true, ignored: true };
  // A walk-in quote's payment link (no customer account, no order): see services/walk-in-quotes.ts.
  if (event.paymentId.startsWith(WALK_IN_PAYMENT_PREFIX)) return handleWalkInWebhook(deps, event);
  const payment = await deps.repos.payments.get(event.paymentId);
  if (!payment || payment.provider !== providerCode || payment.providerReference !== event.providerReference) {
    return { received: true, ignored: true };
  }
  if (event.status === 'PAID') {
    if (payment.status === 'PAID' || payment.status === 'REFUNDED' || payment.status === 'PARTIALLY_REFUNDED') return { received: true };
    if (event.amount && (event.amount.amount !== payment.amount.amount || event.amount.currency !== payment.amount.currency)) {
      // Never mark paid on an amount we did not ask for; finance investigates from the audit log.
      await audit(deps, GATEWAY_ACTOR, 'payment.amount_mismatch', { type: 'PAYMENT', id: payment.id, userId: payment.userId }, { amount: payment.amount }, { amount: event.amount });
      return { received: true, ignored: true };
    }
    await markPaymentPaid(deps, payment, event, GATEWAY_ACTOR);
    return { received: true };
  }
  if (event.status === 'FAILED' && payment.status === 'PENDING') {
    // The Razorpay order stays open, so the customer can try again with the same "Pay now" button.
    const saved = await deps.repos.payments.save({ ...payment, failureReason: event.failureReason });
    await audit(deps, GATEWAY_ACTOR, 'payment.attempt_failed', { type: 'PAYMENT', id: payment.id, userId: payment.userId }, payment, saved);
  }
  return { received: true };
}

export const refundInput = z.object({
  paymentId: z.string().min(1),
  amount: z.number().int().positive(),
  reason: requiredText(500),
});

export async function createRefund(deps: Deps, input: unknown, actor: AdminActor) {
  const data = parse(refundInput, input);
  const payment = await deps.repos.payments.getOrThrow(data.paymentId, 'Payment');
  if (!['PAID', 'PARTIALLY_REFUNDED'].includes(payment.status)) throw badRequest('Only paid payments can be refunded');
  const remaining = payment.amount.amount - payment.refundedAmount;
  if (data.amount > remaining) throw badRequest(`Refund exceeds the refundable amount (${remaining})`);
  const provider = deps.payments.get(payment.provider);
  const result = await provider.refund({ providerReference: payment.providerReference, providerPaymentId: payment.providerPaymentId, amount: { amount: data.amount, currency: payment.amount.currency } });
  const now = deps.clock.now().toISOString();
  const refund: Refund = {
    id: newId(),
    paymentId: payment.id,
    userId: payment.userId,
    amount: { amount: data.amount, currency: payment.amount.currency },
    reason: data.reason,
    status: result.ok ? 'PROCESSED' : 'FAILED',
    processedBy: actor.id,
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
  await deps.repos.refunds.create(refund);
  if (!result.ok) throw badRequest('The payment provider rejected the refund');
  const refundedAmount = payment.refundedAmount + data.amount;
  const full = refundedAmount >= payment.amount.amount;
  const saved = await deps.repos.payments.save({ ...payment, refundedAmount, status: full ? 'REFUNDED' : 'PARTIALLY_REFUNDED' });
  const order = await deps.repos.orders.get(payment.orderId);
  if (order) {
    if (full) await deps.repos.orders.save({ ...order, status: 'REFUNDED' });
    // Credit used and earned move back in proportion to what has been refunded; a full refund also gives the discount
    // use back (unless the offer keeps refunded uses spent).
    await benefitsRefunded(deps, order.id, Math.min(1, refundedAmount / payment.amount.amount), actor);
  }
  await audit(deps, actor, 'payment.refunded', { type: 'PAYMENT', id: payment.id, userId: payment.userId }, payment, saved);
  return { refund, payment: saved };
}

/**
 * A payment completed on an order that had already been cancelled. Records the payment as paid (the money did arrive),
 * refunds an online payment in full through the provider, and tells the customer. A bank transfer, or a refund the
 * provider refuses, is left PAID and finance is alerted to deal with it by hand.
 */
async function refundPaymentOnCancelledOrder(deps: Deps, payment: Payment, order: Order, refs: { providerReference?: string; providerPaymentId?: string }, actor: Actor) {
  const now = deps.clock.now().toISOString();
  const paid = await deps.repos.payments.save({
    ...payment,
    status: 'PAID',
    providerReference: refs.providerReference ?? payment.providerReference,
    providerPaymentId: refs.providerPaymentId ?? payment.providerPaymentId,
    failureReason: undefined,
    paidAt: now,
    nextAction: { type: 'NONE' },
  });
  await audit(deps, actor, 'payment.paid_on_cancelled_order', { type: 'PAYMENT', id: payment.id, userId: payment.userId }, payment, { ...paid, orderNumber: order.orderNumber });
  // A bank transfer is refunded by finance by hand: the manual provider cannot send money back, so nothing is recorded
  // as refunded. Finance decides whether to refund it or to reinstate the order.
  if (paid.provider === 'MANUAL') {
    await alertStaff(deps, `[RootsLocker] Payment recorded on a cancelled order: ${paid.paymentId}`, [
      `Payment ${paid.paymentId} (${formatMoney(paid.amount)}) was recorded as paid on order ${order.orderNumber}, which had already been cancelled.`,
      'Refund the customer, or contact them to place the order again. The payment stays as paid until a refund is recorded in Admin → Payments.',
    ]);
    return paid;
  }
  const remaining = paid.amount.amount - paid.refundedAmount;
  let ok = false;
  try {
    const provider = deps.payments.get(paid.provider);
    ok = (await provider.refund({ providerReference: paid.providerReference, providerPaymentId: paid.providerPaymentId, amount: { amount: remaining, currency: paid.amount.currency } })).ok;
  } catch (err) {
    logger.error('automatic refund failed', { paymentId: paid.id, err });
  }
  const refund: Refund = {
    id: newId(),
    paymentId: paid.id,
    userId: paid.userId,
    amount: { amount: remaining, currency: paid.amount.currency },
    reason: `Automatic refund: order ${order.orderNumber} was cancelled before this payment completed`,
    status: ok ? 'PROCESSED' : 'FAILED',
    processedBy: actor.id,
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
  await deps.repos.refunds.create(refund);
  if (!ok) {
    await alertStaff(deps, `[RootsLocker] Refund needed: payment ${paid.paymentId}`, [
      `Payment ${paid.paymentId} (${formatMoney(paid.amount)}) completed on order ${order.orderNumber}, which had already been cancelled.`,
      'The automatic refund did not go through. Please refund it in Admin → Payments.',
    ]);
    return paid;
  }
  const refunded = await deps.repos.payments.save({ ...paid, refundedAmount: paid.refundedAmount + remaining, status: 'REFUNDED' });
  await audit(deps, actor, 'payment.refunded', { type: 'PAYMENT', id: paid.id, userId: paid.userId }, paid, refunded);
  await notify(deps, paid.userId, 'CUSTOMER_ACTION_REQUIRED', { message: `Your payment of ${formatMoney(paid.amount)} arrived after order ${order.orderNumber} was cancelled, so we have refunded it in full. It can take 5 to 7 working days to reach you.` }, '/account/payments/');
  return refunded;
}

/** E-mails the team's alert addresses (Admin → Configuration). Never fails the caller. */
async function alertStaff(deps: Deps, subject: string, lines: string[]) {
  try {
    const config = await deps.repos.config.get();
    for (const to of config.enquiryAlertEmails) {
      try {
        await deps.email.send({ to, subject, text: lines.join('\n') });
      } catch {
        /* one bad address must not stop the others */
      }
    }
  } catch (err) {
    logger.error('staff alert failed', { subject, err });
  }
}
