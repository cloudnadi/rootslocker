import type { Order } from '@rootslocker/shared';
import { onOrderCompleted } from '../benefits';
import { logger } from '../lib/logger';
import type { Actor, Deps } from './context';

/**
 * Tells the benefits module when an order is complete, so credit earned on it becomes available:
 * - international shipping: the shipment is delivered;
 * - personal shopping: the purchased items are received in the locker;
 * - gift delivered within India: the gift is delivered;
 * - Shop order: once it is paid (there is no delivery step on the order).
 *
 * Called where those things happen, and again after payment (an order can be delivered before it is paid). A daily
 * job catches anything missed. Never fails the caller.
 */

const SYSTEM: Actor = { type: 'SYSTEM', id: 'system:rewards' };

export async function isOrderComplete(deps: Deps, order: Order): Promise<boolean> {
  if (!order.subjectType || !order.subjectId) return true;
  if (order.subjectType === 'SHIPMENT') return (await deps.repos.shipments.get(order.subjectId))?.status === 'DELIVERED';
  if (order.subjectType === 'SHOPPING_REQUEST') return ['RECEIVED', 'COMPLETED'].includes((await deps.repos.shoppingRequests.get(order.subjectId))?.status ?? '');
  if (order.subjectType === 'GIFT_ORDER') return (await deps.repos.giftOrders.get(order.subjectId))?.status === 'DELIVERED';
  return false;
}

/** The shipment, shopping request or gift linked to `orderId` has just completed. */
export async function subjectCompleted(deps: Deps, orderId: string | undefined) {
  if (!orderId) return;
  try {
    await onOrderCompleted(deps, orderId, SYSTEM);
  } catch (err) {
    logger.error('rewards: completion not recorded', { orderId, err });
  }
}

/** After payment: if the order is already complete, its earned credit becomes available now. */
export async function completeIfDone(deps: Deps, orderId: string) {
  try {
    const order = await deps.repos.orders.get(orderId);
    if (order?.earning?.status === 'PENDING' && (await isOrderComplete(deps, order))) await onOrderCompleted(deps, orderId, SYSTEM);
  } catch (err) {
    logger.error('rewards: completion check failed', { orderId, err });
  }
}

/** Daily: paid orders whose earned credit is still pending although the order is complete. */
export async function catchUpEarnings(deps: Deps) {
  const result = { checked: 0, completed: 0 };
  let cursor: string | undefined;
  do {
    const page = await deps.repos.orders.listByStatus('PAID', { limit: 200, cursor, descending: false });
    for (const o of page.items) {
      if (o.earning?.status !== 'PENDING') continue;
      result.checked++;
      if (await isOrderComplete(deps, o)) {
        await onOrderCompleted(deps, o.id, SYSTEM);
        result.completed++;
      }
    }
    cursor = page.nextCursor;
  } while (cursor);
  return result;
}
