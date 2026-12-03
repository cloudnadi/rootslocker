import type { Actor, Deps } from '../services/context';
import { onOrderCompleted, onOrderPaid, onOrderRefunded, onOrderReleased } from './credit';
import { onReferralOrderCompleted, onReferralOrderPaid, onReferralOrderRefunded } from './referrals';
import { commitOffer, releaseOffer, returnOffer } from './offers';

/**
 * What the rest of RootsLocker tells the benefits module about an order. Each step settles both the offer and the
 * credit; each is idempotent and never fails the caller.
 */

/** Paid: the offer use and the credit are spent; credit earned on it is recorded as pending. */
export async function benefitsPaid(deps: Deps, orderId: string, actor: Actor) {
  await commitOffer(deps, orderId, actor);
  await onOrderPaid(deps, orderId, actor);
  await onReferralOrderPaid(deps, orderId);
}

/** Complete (delivered, received in the locker): earned credit becomes available, and a referral may be rewarded. */
export async function benefitsCompleted(deps: Deps, orderId: string, actor: Actor) {
  await onOrderCompleted(deps, orderId, actor);
  await onReferralOrderCompleted(deps, orderId);
}

/** Cancelled before payment: the offer use and the credit go back to the customer. */
export async function benefitsReleased(deps: Deps, orderId: string, actor: Actor) {
  await releaseOffer(deps, orderId, actor);
  await onOrderReleased(deps, orderId, actor);
}

/**
 * Refunded: `fraction` of the payment so far (1 = all of it). Credit used and earned move back in proportion; the
 * offer use is given back only on a full refund.
 */
export async function benefitsRefunded(deps: Deps, orderId: string, fraction: number, actor: Actor) {
  if (fraction >= 1) await returnOffer(deps, orderId, actor);
  await onOrderRefunded(deps, orderId, fraction, actor);
  await onReferralOrderRefunded(deps, orderId, fraction >= 1);
}
