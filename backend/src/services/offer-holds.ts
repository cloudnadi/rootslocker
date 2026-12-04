import { offerHoldEndsAt, type Order, type Payment } from '@rootslocker/shared';
import { benefitsReleased } from '../benefits';
import { badRequest } from '../lib/errors';
import { logger } from '../lib/logger';
import { audit } from './audit';
import type { Actor, Deps } from './context';
import { transitionGift } from './gifts';
import { notify } from './notifications';
import { reopenBlocker, reopenQuotationForOrder } from './payment-recovery';

/**
 * Unpaid orders and the offers they hold (Customer Benefits, decision 13).
 *
 * An unpaid order keeps its discount code or automatic offer for `offerHoldHours` (48 by default), or until its
 * quotation's validity ends if that is sooner. When the hold ends, the order is cancelled and the offer use released;
 * a quotation opens again for the customer to approve. The customer can also do this themselves before paying, to use
 * a different code ("Change discount code").
 *
 * An order is never closed while its payment is authorised or paid. The hold job also leaves alone an order awaiting a
 * bank transfer (the money may be on its way; finance records or fails it). A payment still open is closed first
 * (FAILED); an online payment that completes on a cancelled order anyway is refunded automatically, and staff are
 * alerted about a bank transfer recorded on one (see payments.ts).
 */

const SYSTEM: Actor = { type: 'SYSTEM', id: 'system:offer-holds' };
const BANK_TRANSFER = 'MANUAL';

async function orderPayments(deps: Deps, order: Order): Promise<Payment[]> {
  return (await deps.repos.payments.listAllByOwner(order.userId)).filter((p) => p.orderId === order.id);
}

/**
 * Why the order cannot be closed now, if it cannot; otherwise the open payments to close first. A bank-transfer payment
 * awaiting confirmation blocks it unless `allowBankTransfer` (the customer asking: they know whether they sent money).
 */
async function closable(deps: Deps, order: Order, allowBankTransfer: boolean): Promise<{ blocked?: string; toClose: Payment[] }> {
  if (order.status !== 'PENDING_PAYMENT') return { blocked: `This order is ${order.status.toLowerCase().replace(/_/g, ' ')}, not awaiting payment.`, toClose: [] };
  const payments = await orderPayments(deps, order);
  if (payments.some((p) => p.status === 'PAID' || p.status === 'REFUNDED' || p.status === 'PARTIALLY_REFUNDED')) return { blocked: 'This order is already paid.', toClose: [] };
  if (!allowBankTransfer && payments.some((p) => p.provider === BANK_TRANSFER && p.status === 'PENDING')) {
    return { blocked: 'A bank transfer may already be on its way for this order.', toClose: [] };
  }
  if (payments.some((p) => p.status === 'AUTHORIZED')) return { blocked: 'A payment for this order is being processed. Please wait for it to finish.', toClose: [] };
  return { toClose: payments.filter((p) => p.status === 'PENDING') };
}

/**
 * Cancels an unpaid order and gives back its offer use. A quotation order reopens its quotation (validity kept); a
 * gift order delivered within India is cancelled; a Shop order is cancelled. Throws (and changes nothing) when the
 * order cannot be closed.
 */
export async function closeUnpaidOrder(deps: Deps, order: Order, actor: Actor, opts: { reason: string; message?: string; allowBankTransfer?: boolean }) {
  const { blocked, toClose } = await closable(deps, order, opts.allowBankTransfer ?? false);
  if (blocked) throw badRequest(blocked);
  const q = order.quotationId ? await deps.repos.quotations.getOrThrow(order.quotationId, 'Quotation') : undefined;
  if (q) {
    const why = await reopenBlocker(deps, q);
    if (why) throw badRequest(why);
  }

  // A payment still open at the gateway is closed, so the customer is not asked to pay for a cancelled order.
  for (const p of toClose) {
    const saved = await deps.repos.payments.save({ ...p, status: 'FAILED', failureReason: `Closed: ${opts.reason}` });
    await audit(deps, actor, 'payment.closed', { type: 'PAYMENT', id: p.id, userId: p.userId }, p, saved);
  }

  if (q) return reopenQuotationForOrder(deps, order, q, actor, { reason: opts.reason, message: opts.message, renewValidity: false });

  if (order.subjectType === 'GIFT_ORDER' && order.subjectId) {
    const g = await deps.repos.giftOrders.get(order.subjectId);
    if (g && g.status === 'PENDING_PAYMENT') await transitionGift(deps, g, 'CANCELLED', { cancelledReason: opts.reason });
  }
  const cancelled = await deps.repos.orders.save({ ...order, status: 'CANCELLED' });
  await benefitsReleased(deps, order.id, actor);
  await audit(deps, actor, 'order.cancelled', { type: 'ORDER', id: order.id, userId: order.userId }, order, { ...cancelled, reason: opts.reason });
  if (opts.message) await notify(deps, order.userId, 'CUSTOMER_ACTION_REQUIRED', { message: opts.message }, '/account/payments/');
  return { order: cancelled };
}

/**
 * Scheduled job: closes every unpaid order whose offer hold has ended. Each order is handled on its own, so one that
 * cannot be closed (a bank transfer is expected, say) never stops the others; it is skipped and tried again next run.
 */
export async function releaseExpiredOfferHolds(deps: Deps) {
  const config = await deps.repos.config.get();
  const now = deps.clock.now().toISOString();
  const result = { checked: 0, released: 0, skipped: 0, failed: 0 };
  let cursor: string | undefined;
  const due: Order[] = [];
  do {
    const page = await deps.repos.orders.listByStatus('PENDING_PAYMENT', { limit: 200, cursor, descending: false });
    for (const o of page.items) {
      result.checked++;
      const ends = offerHoldEndsAt(o, config.offerHoldHours);
      if (ends && ends <= now) due.push(o);
    }
    cursor = page.nextCursor;
  } while (cursor);

  for (const order of due) {
    const hours = config.offerHoldHours;
    const quotation = order.quotationId ? await deps.repos.quotations.get(order.quotationId) : undefined;
    const held = [order.offer?.status === 'RESERVED' ? `discount (${order.offer.label})` : '', order.credit?.status === 'RESERVED' ? 'RootsLocker Credit' : ''].filter(Boolean).join(' and ');
    const message = quotation
      ? `Order ${order.orderNumber} was not paid in time, so its ${held} was released and the order cancelled. Quotation ${quotation.quotationNumber} is open again: review and approve it to pay. A code that still applies can be used again.`
      : `Order ${order.orderNumber} was not paid within ${hours} hours, so it was cancelled and its ${held} released. You can place the order again.`;
    try {
      await closeUnpaidOrder(deps, order, SYSTEM, { reason: `Not paid within the ${hours}-hour discount hold`, message });
      result.released++;
    } catch (err) {
      if ((err as { statusCode?: number }).statusCode === 400) {
        result.skipped++;
        logger.info('offer hold not released', { orderId: order.id, reason: (err as Error).message });
      } else {
        result.failed++;
        logger.error('offer hold release failed', { orderId: order.id, err });
      }
    }
  }
  return result;
}

/**
 * The customer wants to approve again with a different discount code (or add one they forgot). Cancels their unpaid
 * order and reopens its quotation. Only for orders that came from a quotation: a gift order can be cancelled and placed
 * again, and a Shop order placed again from the cart.
 */
export async function changeOrderOffer(deps: Deps, userId: string, orderId: string, actor: Actor) {
  const order = await deps.repos.orders.getOwned(orderId, userId, 'Order');
  if (!order.quotationId) throw badRequest('The discount on this order cannot be changed here. Cancel the order and place it again.');
  const { quotation } = (await closeUnpaidOrder(deps, order, actor, { reason: 'Customer is changing the discount code', allowBankTransfer: true })) as { quotation: { id: string } };
  return { quotationId: quotation.id };
}

/**
 * The customer cancels an unpaid order that has no quotation (a Shop order, or a hamper delivered within India), from
 * Payments. Its open payment is closed and its offer or credit given back. Quotation orders are cancelled from their
 * quotation, which reopens it. A bank transfer the customer says they have not sent is allowed through here: they know.
 */
export async function cancelOwnUnpaidOrder(deps: Deps, userId: string, orderId: string, actor: Actor) {
  const order = await deps.repos.orders.getOwned(orderId, userId, 'Order');
  if (order.quotationId) throw badRequest('This order comes from a quotation. Open the quotation to change or cancel it.');
  return closeUnpaidOrder(deps, order, actor, { reason: 'Cancelled by customer', allowBankTransfer: true });
}
