import { z } from 'zod';
import {
  GIFT_ORDER_TRANSITIONS,
  QUOTATION_TRANSITIONS,
  SHOPPING_REQUEST_TRANSITIONS,
  assertTransition,
  formatMoney,
  type Order,
  type Payment,
  type Quotation,
} from '@rootslocker/shared';
import { addDays } from '../lib/clock';
import { badRequest } from '../lib/errors';
import { parse, requiredText } from '../lib/validation';
import { audit } from './audit';
import type { Actor, AdminActor, Deps } from './context';
import { notify } from './notifications';
import { startPayment } from './payments';
import { transitionShipment } from './shipments';
import { benefitsReleased } from '../benefits';

/**
 * Payment recovery for staff (Admin → Payments → "Needs attention"): unpaid orders whose payment never started, or
 * whose last attempt failed, and the two ways out — start a new payment for the customer, or reopen the quotation so
 * the customer approves it again (the unpaid order is cancelled).
 */

export type PaymentIssue = 'NO_PAYMENT' | 'FAILED';

export interface PaymentIssueRow {
  issue: PaymentIssue;
  order: Pick<Order, 'id' | 'orderNumber' | 'amount' | 'transactionType' | 'subjectType' | 'subjectId' | 'createdAt'>;
  customer: { userId: string; name?: string; email?: string };
  quotation?: { id: string; quotationNumber: string };
  latest?: Pick<Payment, 'id' | 'paymentId' | 'status' | 'failureReason' | 'createdAt'>;
  /** The quotation can be reopened for the customer to approve again. */
  canReopen: boolean;
  /** Why it cannot, when it has a quotation that cannot be reopened. */
  reopenBlockedReason?: string;
}

const OPEN = new Set(['PENDING', 'AUTHORIZED']);

async function orderPayments(deps: Deps, order: Order) {
  return (await deps.repos.payments.listAllByOwner(order.userId)).filter((p) => p.orderId === order.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Every unpaid order with no payment, or whose latest payment failed, oldest first. */
export async function listPaymentIssues(deps: Deps): Promise<{ items: PaymentIssueRow[] }> {
  const orders: Order[] = [];
  let cursor: string | undefined;
  do {
    const page = await deps.repos.orders.listByStatus('PENDING_PAYMENT', { limit: 200, cursor, descending: false });
    orders.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);

  const items: PaymentIssueRow[] = [];
  for (const order of orders) {
    const payments = await orderPayments(deps, order);
    const latest = payments[0];
    if (latest && latest.status !== 'FAILED') continue;
    const [user, quotation] = await Promise.all([deps.repos.users.get(order.userId), order.quotationId ? deps.repos.quotations.get(order.quotationId) : undefined]);
    const blocked = quotation ? await reopenBlocker(deps, quotation) : undefined;
    items.push({
      issue: latest ? 'FAILED' : 'NO_PAYMENT',
      order: { id: order.id, orderNumber: order.orderNumber, amount: order.amount, transactionType: order.transactionType, subjectType: order.subjectType, subjectId: order.subjectId, createdAt: order.createdAt },
      customer: { userId: order.userId, name: user?.fullName, email: user?.email },
      ...(quotation ? { quotation: { id: quotation.id, quotationNumber: quotation.quotationNumber } } : {}),
      ...(latest ? { latest: { id: latest.id, paymentId: latest.paymentId, status: latest.status, failureReason: latest.failureReason, createdAt: latest.createdAt } } : {}),
      canReopen: !!quotation && !blocked,
      ...(quotation && blocked ? { reopenBlockedReason: blocked } : {}),
    });
  }
  return { items };
}

/**
 * Why a quotation cannot be reopened, if it cannot: the shipment, shopping request or gift it is for has moved on past
 * "awaiting payment" (for example staff marked the shipment delivered), so there is no approval to go back to.
 */
export async function reopenBlocker(deps: Deps, q: { subjectType: string; subjectId: string; status: string }): Promise<string | undefined> {
  if (q.status !== 'APPROVED') return `The quotation is ${q.status.toLowerCase()}, not approved`;
  const moved = (what: string, ref: string, status: string) =>
    `${what} ${ref} is already ${status.toLowerCase().replace(/_/g, ' ')}, so there is no approval to go back to. Start a payment so the customer pays, or a bank-transfer payment to record when they have paid.`;
  if (q.subjectType === 'SHOPPING_REQUEST') {
    const sr = await deps.repos.shoppingRequests.get(q.subjectId);
    if (sr && !['APPROVED', 'CUSTOMER_APPROVAL_REQUIRED'].includes(sr.status)) return moved('Shopping request', sr.requestNumber, sr.status);
  } else if (q.subjectType === 'GIFT_ORDER') {
    const g = await deps.repos.giftOrders.get(q.subjectId);
    if (g && !['PENDING_PAYMENT', 'QUOTATION_SENT'].includes(g.status)) return moved('Gift order', g.giftOrderNumber, g.status);
  } else {
    const s = await deps.repos.shipments.get(q.subjectId);
    if (s && !['PAYMENT_PENDING', 'QUOTATION_PENDING'].includes(s.status)) return moved('Shipment', s.shipmentNumber, s.status);
  }
  return undefined;
}

async function unpaidOrder(deps: Deps, orderId: string) {
  const order = await deps.repos.orders.getOrThrow(orderId, 'Order');
  if (order.status !== 'PENDING_PAYMENT') throw badRequest(`This order is ${order.status.toLowerCase().replace(/_/g, ' ')}, not awaiting payment`);
  return order;
}

/**
 * Starts a new payment for an unpaid order (a payment that never started is restarted in place). The customer then
 * sees it under Payments and is told. If the gateway is still failing, the payment comes back FAILED with the reason.
 * `manual` makes it a bank-transfer payment (no gateway call), which finance records as paid when the money arrives:
 * the way to settle an order the customer pays outside the website, or while the gateway is down.
 */
export const startPaymentInput = z.object({
  /** A bank-transfer payment (MANUAL): finance records it as paid in Admin → Payments when the money arrives. */
  manual: z.boolean().default(false),
});

export async function adminStartPayment(deps: Deps, orderId: string, actor: AdminActor, input: unknown = {}) {
  const { manual } = parse(startPaymentInput, input ?? {});
  const order = await unpaidOrder(deps, orderId);
  const payments = await orderPayments(deps, order);
  const open = payments.find((p) => OPEN.has(p.status));
  if (open) throw badRequest(`Payment ${open.paymentId} is already waiting for the customer`);
  const user = await deps.repos.users.getOrThrow(order.userId, 'Customer');
  const unstarted = payments.find((p) => p.status === 'FAILED' && !p.providerReference && !p.providerPaymentId);
  const payment = await startPayment(deps, order, user.email, unstarted, manual ? 'MANUAL' : undefined);
  await audit(deps, actor, 'payment.started_by_staff', { type: 'PAYMENT', id: payment.id, userId: order.userId }, undefined, { orderId: order.id, status: payment.status, provider: payment.provider });
  if (payment.status !== 'FAILED') {
    await notify(deps, order.userId, 'CUSTOMER_ACTION_REQUIRED', { message: `Your payment of ${formatMoney(payment.amount)} for order ${order.orderNumber} is ready. Please complete it from Payments.` }, '/account/payments/');
  }
  return payment;
}

export const reopenInput = z.object({ reason: requiredText(500) });

/**
 * Cancels an unpaid order and reopens its quotation, so the customer sees "Awaiting approval" again and can approve
 * (and pay) afresh, or the team can send a new quotation. Refused while a payment could still complete (pending or
 * authorised): record that payment as failed first, so a late payment can never land on a cancelled order.
 */
export async function adminReopenQuotation(deps: Deps, orderId: string, input: unknown, actor: AdminActor) {
  const { reason } = parse(reopenInput, input);
  const order = await unpaidOrder(deps, orderId);
  if (!order.quotationId) throw badRequest('This order did not come from a quotation. Start a new payment instead.');
  const open = (await orderPayments(deps, order)).find((p) => OPEN.has(p.status) || p.status === 'PAID');
  if (open) throw badRequest(`Payment ${open.paymentId} is ${open.status.toLowerCase()}. Record it as failed in Payments first, if the customer will not complete it.`);
  const q = await deps.repos.quotations.getOrThrow(order.quotationId, 'Quotation');
  // Checked before anything is written, so a refusal changes nothing.
  const blocked = await reopenBlocker(deps, q);
  if (blocked) throw badRequest(blocked);
  return reopenQuotationForOrder(deps, order, q, actor, {
    reason,
    message: `Your payment for quotation ${q.quotationNumber} did not go through. The quotation is open again: please review and approve it to pay.`,
  });
}

/**
 * Cancels an unpaid order that came from a quotation and puts the quotation back to "Awaiting approval": the shipment,
 * shopping request or gift goes back to where it was when the quotation was sent, any offer use is given back, and an
 * expired validity is renewed (unless `renewValidity` is false). The caller checks first that nothing can still be paid on the order and that
 * `reopenBlocker` has no objection.
 */
export async function reopenQuotationForOrder(deps: Deps, order: Order, q: Quotation, actor: Actor, opts: { reason: string; message?: string; renewValidity?: boolean }) {
  const { reason, message, renewValidity = true } = opts;
  assertTransition('Quotation', QUOTATION_TRANSITIONS, q.status, 'SENT');
  const config = await deps.repos.config.get();
  const now = deps.clock.now();

  // The record the quotation is for goes back to where it was when the quotation was sent.
  if (q.subjectType === 'SHOPPING_REQUEST') {
    const sr = await deps.repos.shoppingRequests.getOrThrow(q.subjectId, 'Shopping request');
    if (sr.status !== 'CUSTOMER_APPROVAL_REQUIRED') assertTransition('ShoppingRequest', SHOPPING_REQUEST_TRANSITIONS, sr.status, 'CUSTOMER_APPROVAL_REQUIRED');
    await deps.repos.shoppingRequests.save({ ...sr, status: 'CUSTOMER_APPROVAL_REQUIRED', orderId: undefined, activeQuotationId: q.id });
  } else if (q.subjectType === 'GIFT_ORDER') {
    const g = await deps.repos.giftOrders.getOrThrow(q.subjectId, 'Gift order');
    if (g.status !== 'QUOTATION_SENT') assertTransition('GiftOrder', GIFT_ORDER_TRANSITIONS, g.status, 'QUOTATION_SENT');
    await deps.repos.giftOrders.save({ ...g, status: 'QUOTATION_SENT', orderId: undefined, activeQuotationId: q.id });
  } else {
    const s = await deps.repos.shipments.getOrThrow(q.subjectId, 'Shipment');
    await transitionShipment(deps, s, 'QUOTATION_PENDING', { orderId: undefined, activeQuotationId: q.id }, 'Quotation reopened — awaiting your approval');
  }

  const cancelled = await deps.repos.orders.save({ ...order, status: 'CANCELLED' });
  // Any discount code the cancelled order held is given back, so the customer can use it when approving again.
  await benefitsReleased(deps, order.id, actor);
  // An expired validity would make the reopened quotation unusable: staff give the customer the usual time again.
  // When the customer's own hold ran out, the validity is kept: an expired quotation then asks for a new one.
  const validUntil = renewValidity && q.validUntil && q.validUntil < now.toISOString() ? addDays(now, config.quotationValidityDays).toISOString() : q.validUntil;
  const reopened = await deps.repos.quotations.save({ ...q, status: 'SENT', approvedAt: undefined, validUntil });
  await audit(deps, actor, 'quotation.reopened', { type: 'QUOTATION', id: q.id, userId: q.userId }, q, { ...reopened, reason, cancelledOrder: order.orderNumber });
  await audit(deps, actor, 'order.cancelled', { type: 'ORDER', id: order.id, userId: order.userId }, order, { ...cancelled, reason });
  if (message) await notify(deps, q.userId, 'CUSTOMER_ACTION_REQUIRED', { message }, `/account/quotations/view/?id=${q.id}`);
  return { quotation: reopened, order: cancelled };
}
