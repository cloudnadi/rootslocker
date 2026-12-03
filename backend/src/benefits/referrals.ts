import { randomInt } from 'node:crypto';
import {
  DEFAULT_OFFER_LINE_CODES,
  REFERRAL_CODE_PATTERN,
  eligibleChargesInr,
  normalizeOfferCode,
  referralCodeName,
  referralSettings,
  rewardsSettings,
  sameAddress,
  sameContact,
  type Offer,
  type Order,
  type QuotationLine,
  type Referral,
  type ReferralSettings,
} from '@rootslocker/shared';
import { z } from 'zod';
import { badRequest, notFound } from '../lib/errors';
import { logger } from '../lib/logger';
import { parse } from '../lib/validation';
import { audit } from '../services/audit';
import type { Actor, AdminActor, Deps } from '../services/context';
import { notify } from '../services/notifications';
import { grantCredit, revokeGrant } from './credit';

/**
 * Referrals (see docs/benefits.md). The friend's first-order discount is a system offer (id REFERRAL_OFFER_ID) that the
 * offers engine applies automatically, only for a customer with a pending referral; the referrer's reward is a
 * RootsLocker Credit grant (`ref-<referredId>`) when the friend's qualifying order completes.
 */

export const REFERRAL_OFFER_ID = 'referral-welcome';
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const YEAR = 365 * 86_400_000;
const PAID_ORDER_STATUSES = new Set(['PAID', 'FULFILLING', 'COMPLETED', 'REFUNDED']);

/** The referral settings, and whether referrals are running (they need RootsLocker Credit on too). */
async function settingsOf(deps: Deps): Promise<{ s: ReferralSettings; live: boolean }> {
  const config = await deps.repos.config.get();
  const s = referralSettings(config);
  return { s, live: s.enabled && rewardsSettings(config).enabled };
}

async function hasPaidOrder(deps: Deps, userId: string) {
  return (await deps.repos.orders.listAllByOwner(userId)).some((o) => PAID_ORDER_STATUSES.has(o.status));
}

/** The customer's own code, created the first time it is asked for (name + 3 characters; retried on a clash). */
export async function ensureReferralCode(deps: Deps, userId: string): Promise<string> {
  const existing = await deps.repos.referrals.profile(userId);
  if (existing) return existing.code;
  const user = await deps.repos.users.getOrThrow(userId, 'Customer');
  const name = referralCodeName(user.fullName);
  for (let i = 0; i < 20; i++) {
    let tail = '';
    for (let j = 0; j < 3; j++) tail += CODE_CHARS[randomInt(CODE_CHARS.length)];
    const code = `${name}-${tail}`;
    try {
      await deps.repos.referrals.createProfile({ userId, code, createdAt: deps.clock.now().toISOString() });
      return code;
    } catch (err) {
      if ((err as Error).name !== 'VersionConflictError') throw err;
      const raced = await deps.repos.referrals.profile(userId);
      if (raced) return raced.code;
    }
  }
  throw new Error('Could not create a referral code');
}

/**
 * Why `userId` can't be referred with `code` (undefined when they can): the code must exist, not be their own, and
 * they must be new (no paid order) and not referred already. The same e-mail or phone as the referrer counts as their
 * own code.
 */
async function referralBlocker(deps: Deps, userId: string, code: string): Promise<{ reason?: string; referrerId?: string }> {
  const referrerId = REFERRAL_CODE_PATTERN.test(code) ? await deps.repos.referrals.userForCode(code) : undefined;
  if (!referrerId) return { reason: 'This referral code was not found. Check it and try again.' };
  if (referrerId === userId) return { reason: 'You can’t use your own referral code.' };
  if (await deps.repos.referrals.referralOf(userId)) return { reason: 'You have already been referred.' };
  if (await hasPaidOrder(deps, userId)) return { reason: 'Referral codes are for new customers, before their first order.' };
  const [me, them] = await Promise.all([deps.repos.users.get(userId), deps.repos.users.get(referrerId)]);
  if (me && them && sameContact(me, them)) return { reason: 'You can’t use your own referral code.' };
  return { referrerId };
}

const newReferral = (referrerId: string, referredId: string, code: string, now: string): Referral => ({
  id: referredId, referrerId, referredId, code, status: 'PENDING', createdAt: now, updatedAt: now, version: 1,
});

export const attachReferralInput = z.object({ code: z.string().trim().min(4).max(20) });

/** The customer enters a referral code (from a link, at signup, or on their Rewards page). */
export async function attachReferral(deps: Deps, userId: string, body: unknown, actor: Actor) {
  const { live } = await settingsOf(deps);
  if (!live) throw badRequest('Referrals are not available right now.');
  const code = normalizeOfferCode(parse(attachReferralInput, body).code);
  const { reason, referrerId } = await referralBlocker(deps, userId, code);
  if (reason) throw badRequest(reason);
  const r = newReferral(referrerId!, userId, code, deps.clock.now().toISOString());
  try {
    await deps.repos.referrals.create(r);
  } catch (err) {
    if ((err as Error).name === 'VersionConflictError') throw badRequest('You have already been referred.');
    throw err;
  }
  await audit(deps, actor, 'referral.created', { type: 'CUSTOMER', id: userId, userId }, undefined, { code, referrerId });
  return r;
}

/** The friend's first-order discount, kept in step with the referral settings. */
async function referralOffer(deps: Deps, s: ReferralSettings): Promise<Offer> {
  const existing = await deps.repos.offers.get(REFERRAL_OFFER_ID);
  const benefit = { type: 'FIXED' as const, amountInr: s.refereeDiscountInr };
  if (existing && existing.benefit.type === 'FIXED' && existing.benefit.amountInr === s.refereeDiscountInr) return existing;
  const now = deps.clock.now().toISOString();
  const offer: Offer = existing
    ? { ...existing, benefit }
    : {
        id: REFERRAL_OFFER_ID, name: 'Referral welcome', description: 'Welcome discount for customers referred by a friend', automatic: false, status: 'ACTIVE', benefit,
        eligibleLineCodes: DEFAULT_OFFER_LINE_CODES, orderTypes: [], destinations: [], perCustomerLimit: 1, firstOrderOnly: true, system: 'REFERRAL',
        usage: { reserved: 0, redeemed: 0, reservedDiscountInr: 0, redeemedDiscountInr: 0 }, createdBy: 'system', createdAt: now, updatedAt: now, version: 0,
      };
  try {
    return existing ? await deps.repos.offers.save(offer) : await deps.repos.offers.create(offer);
  } catch (err) {
    if ((err as Error).name !== 'VersionConflictError') throw err;
    return (await deps.repos.offers.get(REFERRAL_OFFER_ID))!;
  }
}

/**
 * The referral discount as a candidate offer for this checkout, if it applies: the customer has a pending referral, or
 * entered a referral code they can use (`code`). Its eligible charges must reach the qualifying amount.
 */
export async function referralCandidate(
  deps: Deps,
  ctx: { userId: string; lines: Pick<QuotationLine, 'code' | 'amount'>[] },
  code?: string,
): Promise<{ offer?: Offer; enteredCode?: string; rejected?: boolean; tooSmall?: boolean }> {
  const { s, live } = await settingsOf(deps);
  if (!live) return {};
  let enteredCode: string | undefined;
  const existing = await deps.repos.referrals.referralOf(ctx.userId);
  if (code && REFERRAL_CODE_PATTERN.test(code)) {
    if (existing?.code === code && existing.status === 'PENDING') enteredCode = undefined;
    else if ((await referralBlocker(deps, ctx.userId, code)).reason) return { rejected: true };
    else enteredCode = code;
  }
  if (!enteredCode && existing?.status !== 'PENDING') return {};
  const offer = await referralOffer(deps, s);
  const tooSmall = eligibleChargesInr(ctx.lines, offer.eligibleLineCodes) < s.minQualifyingInr;
  return { offer, enteredCode, tooSmall };
}

/** Is `code` a referral code (so the discount box should look it up as one)? */
export const isReferralCode = (code: string) => REFERRAL_CODE_PATTERN.test(code);

/** The write that records a referral entered at checkout, in the same transaction as the order. */
export function referralCreateOp(deps: Deps, referrerId: string, referredId: string, code: string, now: string) {
  return deps.repos.referrals.createOp(newReferral(referrerId, referredId, code, now));
}

export async function referrerFor(deps: Deps, code: string) {
  return deps.repos.referrals.userForCode(code);
}

// ---------------------------------------------------------------------------------------------------------------
// Following the friend's orders
// ---------------------------------------------------------------------------------------------------------------

/** Eligible charges of the order before the offer and credit (paise). */
function orderEligibleInr(o: Order) {
  return (o.rewardsBaseInr ?? 0) + (o.credit?.amountInr ?? 0) + (o.offer && o.offer.status !== 'RELEASED' ? o.offer.discountInr : 0);
}

async function quietly(what: string, ctx: Record<string, unknown>, fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (err) {
    logger.error(`referral: ${what} failed`, { ...ctx, err });
  }
}

/** The friend paid an order: the first with enough eligible charges becomes the qualifying order. */
export async function onReferralOrderPaid(deps: Deps, orderId: string) {
  await quietly('paid', { orderId }, async () => {
    const order = await deps.repos.orders.get(orderId);
    if (!order) return;
    const r = await deps.repos.referrals.referralOf(order.userId);
    if (!r || r.status !== 'PENDING') return;
    const { s } = await settingsOf(deps);
    if (orderEligibleInr(order) < s.minQualifyingInr) return;
    await deps.repos.referrals.save({ ...r, status: 'QUALIFIED', orderId: order.id, orderNumber: order.orderNumber }, deps.clock.now().toISOString());
  });
}

/**
 * The qualifying order completed: the referrer gets their credit, unless the referral needs a look first (they reached
 * the yearly cap, or the friend's delivery address is the referrer's own).
 */
export async function onReferralOrderCompleted(deps: Deps, orderId: string) {
  await quietly('completed', { orderId }, async () => {
    const order = await deps.repos.orders.get(orderId);
    if (!order || order.status !== 'PAID') return;
    const r = await deps.repos.referrals.referralOf(order.userId);
    if (!r || r.status !== 'QUALIFIED' || r.orderId !== order.id) return;
    const { s } = await settingsOf(deps);
    const now = deps.clock.now();
    const since = new Date(now.getTime() - YEAR).toISOString();
    const rewarded = (await deps.repos.referrals.byReferrer(r.referrerId)).filter((x) => x.status === 'REWARDED' && (x.rewardedAt ?? '') >= since).length;
    if (rewarded >= s.maxPerYear) {
      await deps.repos.referrals.save({ ...r, status: 'REVIEW', reason: `The referrer already has ${rewarded} rewarded referrals in 12 months (limit ${s.maxPerYear}).` }, now.toISOString());
      return;
    }
    const [mine, theirs] = await Promise.all([deps.repos.addresses.listAllByOwner(r.referredId), deps.repos.addresses.listAllByOwner(r.referrerId)]);
    if (mine.some((a) => theirs.some((b) => sameAddress(a, b)))) {
      await deps.repos.referrals.save({ ...r, status: 'REVIEW', reason: 'The friend has the same delivery address as the referrer.' }, now.toISOString());
      return;
    }
    await reward(deps, r, { type: 'SYSTEM', id: 'system:referrals' });
  });
}

async function reward(deps: Deps, r: Referral, actor: Actor) {
  const { s } = await settingsOf(deps);
  await grantCredit(
    deps,
    { userId: r.referrerId, lotId: `ref-${r.referredId}`, category: 'REFERRAL', amountInr: s.referrerCreditInr, description: `Referral reward: your friend’s order ${r.orderNumber ?? ''}`.trim(), orderId: r.orderId, referralId: r.id },
    actor,
    'EARNED',
  );
  const now = deps.clock.now().toISOString();
  const fresh = (await deps.repos.referrals.referralOf(r.referredId)) ?? r;
  await deps.repos.referrals.save({ ...fresh, status: 'REWARDED', rewardedAt: now, reason: undefined }, now);
}

/** The qualifying order was fully refunded: the referrer's reward is taken back (or never given). */
export async function onReferralOrderRefunded(deps: Deps, orderId: string, full: boolean) {
  if (!full) return;
  await quietly('refunded', { orderId }, async () => {
    const order = await deps.repos.orders.get(orderId);
    if (!order) return;
    const r = await deps.repos.referrals.referralOf(order.userId);
    if (!r || r.orderId !== order.id) return;
    const now = deps.clock.now().toISOString();
    if (r.status === 'REWARDED') {
      await revokeGrant(deps, r.referrerId, `ref-${r.referredId}`, `Referral reward taken back: order ${order.orderNumber} was refunded`, { type: 'SYSTEM', id: 'system:referrals' });
      await deps.repos.referrals.save({ ...r, status: 'REVERSED', reason: `Order ${order.orderNumber} was refunded.` }, now);
    } else if (r.status === 'QUALIFIED' || r.status === 'REVIEW') {
      await deps.repos.referrals.save({ ...r, status: 'REJECTED', reason: `Order ${order.orderNumber} was refunded.` }, now);
    }
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Reads and staff actions
// ---------------------------------------------------------------------------------------------------------------

/** The customer's code and link, the friends they referred, and whether they can still enter a code themselves. */
export async function myReferrals(deps: Deps, userId: string) {
  const { s, live } = await settingsOf(deps);
  if (!live) return { enabled: false as const };
  const code = await ensureReferralCode(deps, userId);
  const mine = await deps.repos.referrals.byReferrer(userId);
  const referredBy = await deps.repos.referrals.referralOf(userId);
  return {
    enabled: true as const,
    code,
    linkPath: `/r/?c=${encodeURIComponent(code)}`,
    friendDiscountInr: s.refereeDiscountInr,
    rewardInr: s.referrerCreditInr,
    minQualifyingInr: s.minQualifyingInr,
    linkDays: s.linkDays,
    invited: mine.length,
    rewarded: mine.filter((r) => r.status === 'REWARDED').length,
    waiting: mine.filter((r) => r.status === 'PENDING' || r.status === 'QUALIFIED' || r.status === 'REVIEW').length,
    referredBy: referredBy ? { code: referredBy.code, status: referredBy.status } : undefined,
    canEnterCode: !referredBy && !(await hasPaidOrder(deps, userId)),
  };
}

/** Every referral with both customers' names, newest first, and counts by status. */
export async function listReferrals(deps: Deps) {
  const items = await deps.repos.referrals.list();
  const names = new Map<string, string>();
  for (const id of new Set(items.flatMap((r) => [r.referrerId, r.referredId]))) {
    const u = await deps.repos.users.get(id);
    names.set(id, u?.fullName ?? u?.email ?? id);
  }
  const counts: Record<string, number> = {};
  for (const r of items) counts[r.status] = (counts[r.status] ?? 0) + 1;
  return { items: items.map((r) => ({ ...r, referrerName: names.get(r.referrerId), referredName: names.get(r.referredId) })), counts };
}

export const reviewReferralInput = z.object({ decision: z.enum(['APPROVE', 'REJECT']), note: z.string().trim().max(300).optional() });

/** Staff decide a referral in review: approve pays the referrer, reject closes it. */
export async function reviewReferral(deps: Deps, referredId: string, body: unknown, actor: AdminActor) {
  const { decision, note } = parse(reviewReferralInput, body);
  const r = await deps.repos.referrals.referralOf(referredId);
  if (!r) throw notFound('Referral');
  if (r.status !== 'REVIEW') throw badRequest('Only referrals in review can be decided.');
  if (decision === 'APPROVE') {
    await reward(deps, { ...r, reviewedBy: actor.id }, actor);
    await notify(deps, r.referrerId, 'CUSTOMER_ACTION_REQUIRED', { message: `Your referral reward is in your RootsLocker Credit. Thank you for telling a friend about RootsLocker.` }, '/account/rewards/');
  } else {
    await deps.repos.referrals.save({ ...r, status: 'REJECTED', reviewedBy: actor.id, reason: note || r.reason }, deps.clock.now().toISOString());
  }
  await audit(deps, actor, `referral.${decision === 'APPROVE' ? 'approved' : 'rejected'}`, { type: 'CUSTOMER', id: referredId, userId: referredId }, r, { decision, note });
  return deps.repos.referrals.referralOf(referredId);
}

