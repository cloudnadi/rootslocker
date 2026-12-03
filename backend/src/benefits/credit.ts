import {
  allocateCredit,
  convertFromInr,
  creditEarned,
  creditEligibleInr,
  creditRupees,
  creditUsable,
  formatMoney,
  proportionOf,
  rewardsSettings,
  type CreditCategory,
  type CreditLot,
  type LedgerType,
  type Order,
  type OrderCredit,
  type RewardAccount,
  type RewardLedgerEntry,
  type RewardsSettings,
} from '@rootslocker/shared';
import { z } from 'zod';
import type { WriteOp } from '../data/store';
import { parse } from '../lib/validation';
import { AppError, badRequest, forbidden } from '../lib/errors';
import { newId } from '../lib/ids';
import { logger } from '../lib/logger';
import { audit } from '../services/audit';
import type { Actor, AdminActor, Deps } from '../services/context';
import { notify } from '../services/notifications';
import type { OfferCheckout } from './offers';

/**
 * RootsLocker Credit (see shared/src/benefits/credit.ts for the model and docs/benefits.md for the rules).
 *
 * Every change to a customer's credit is one all-or-nothing write: the lots it touches (each with its version), the
 * account totals (with their version) and a ledger entry. A write that loses a race is read again and retried.
 */

const ATTEMPTS = 5;
const DAY = 86_400_000;
const inr = (paise: number) => formatMoney({ amount: paise, currency: 'INR' });
const addDays = (iso: string, days: number) => new Date(new Date(iso).getTime() + days * DAY).toISOString();

async function settingsOf(deps: Deps): Promise<RewardsSettings> {
  return rewardsSettings(await deps.repos.config.get());
}

function ledger(userId: string, type: LedgerType, amountInr: number, now: string, actorId: string, extra: Partial<RewardLedgerEntry> & { description: string }): RewardLedgerEntry {
  return { id: newId(), userId, type, amountInr, createdAt: now, actorId, ...extra };
}

/** Runs `attempt` until its write goes through without a version conflict. */
async function retrying<T>(what: string, attempt: () => Promise<T>): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await attempt();
    } catch (err) {
      if ((err as Error).name !== 'VersionConflictError' || i >= ATTEMPTS) {
        if ((err as Error).name === 'VersionConflictError') logger.warn('credit write kept conflicting', { what });
        throw err;
      }
    }
  }
}

/** Never fails the caller (payment, delivery, refund): logs instead. */
async function quietly(what: string, ctx: Record<string, unknown>, fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (err) {
    logger.error(`credit: ${what} failed`, { ...ctx, err });
  }
}

// ---------------------------------------------------------------------------------------------------------------
// At checkout
// ---------------------------------------------------------------------------------------------------------------

export interface CreditPreview {
  enabled: boolean;
  availableInr: number;
  /** The most credit usable on this order (0 below the minimum balance). */
  usableInr: number;
  minRedeemInr: number;
  maxRedeemPct: number;
}

/** What credit the customer has and can use on an order, after the offer's discount. */
export async function previewCredit(deps: Deps, ctx: OfferCheckout, offerDiscountInr: number): Promise<CreditPreview> {
  const s = await settingsOf(deps);
  const account = await deps.repos.credit.account(ctx.userId, deps.clock.now().toISOString());
  const usableInr = s.enabled ? creditUsable(account.availableInr, creditEligibleInr(ctx.lines, s, offerDiscountInr), s) : 0;
  return { enabled: s.enabled, availableInr: account.availableInr, usableInr, minRedeemInr: s.minRedeemInr, maxRedeemPct: s.maxRedeemPct };
}

/** Credit to take off an order, decided at checkout (before the order exists). */
export interface CreditDraft {
  amountInr: number;
  allocations: { lotId: string; amountInr: number }[];
  holdUntil?: string;
}

/**
 * Checks the credit the customer asked to use and returns what to write with the order: the lots taken down, the
 * account moved from available to reserved, a RESERVED ledger entry. Throws 409 when what they can use changed
 * since they saw it, so they look again before paying.
 */
export async function planCredit(
  deps: Deps,
  ctx: OfferCheckout,
  offerDiscountInr: number,
  requestedInr: number,
  now: string,
): Promise<{ draft?: CreditDraft; ops: (orderId: string, orderNumber: string) => WriteOp[]; earnableInr: number }> {
  const s = await settingsOf(deps);
  const eligibleInr = creditEligibleInr(ctx.lines, s, offerDiscountInr);
  if (!requestedInr) return { ops: () => [], earnableInr: eligibleInr };
  if (!s.enabled) throw badRequest('RootsLocker Credit is not available right now.');
  if (requestedInr % 100) throw badRequest('Use credit in whole rupees.');
  const account = await deps.repos.credit.account(ctx.userId, now);
  const usable = creditUsable(account.availableInr, eligibleInr, s);
  if (requestedInr > usable) {
    throw new AppError(409, 'CREDIT_CHANGED', usable ? `You can use up to ${inr(usable)} of credit on this order. Please check and confirm again.` : 'Credit can no longer be used on this order. Please check and confirm again.', { usableInr: usable });
  }
  const lots = await deps.repos.credit.lots(ctx.userId);
  const allocations = allocateCredit(lots, requestedInr);
  const byId = new Map(lots.map((l) => [l.lotId, l]));
  return {
    draft: { amountInr: requestedInr, allocations },
    earnableInr: eligibleInr - requestedInr,
    ops: (orderId, orderNumber) => [
      ...allocations.map((a) => deps.repos.credit.lotOp({ ...byId.get(a.lotId)!, remainingInr: byId.get(a.lotId)!.remainingInr - a.amountInr }).op),
      deps.repos.credit.accountOp({ ...account, availableInr: account.availableInr - requestedInr, reservedInr: account.reservedInr + requestedInr }, now).op,
      deps.repos.credit.ledgerOp(ledger(ctx.userId, 'RESERVED', requestedInr, now, ctx.userId, { orderId, description: `Order ${orderNumber}` })),
    ],
  };
}

/** The order with the credit taken off (after any offer): the payment is for what is left. */
export function withCredit(order: Order, draft: CreditDraft | undefined, earnableInr: number): Order {
  const base = { ...order, rewardsBaseInr: Math.max(0, earnableInr) };
  if (!draft) return base;
  // Converted at the order's own locked rate, like an offer's discount.
  const amount = Math.min(order.amount.amount, convertFromInr(draft.amountInr, order.amount.currency, order.exchangeRate));
  return {
    ...base,
    amount: { ...order.amount, amount: order.amount.amount - amount },
    baseAmountInr: order.baseAmountInr - draft.amountInr,
    credit: { amountInr: draft.amountInr, amount, status: 'RESERVED', allocations: draft.allocations, ...(draft.holdUntil ? { holdUntil: draft.holdUntil } : {}) },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Settling credit used on an order
// ---------------------------------------------------------------------------------------------------------------

/** Puts `parts` back on their lots (an expired lot comes back to life with at least 30 days). */
async function giveBack(deps: Deps, userId: string, parts: { lotId: string; amountInr: number }[], now: string): Promise<WriteOp[]> {
  const ops: WriteOp[] = [];
  const floor = addDays(now, 30);
  for (const p of parts) {
    const lot = await deps.repos.credit.lot(userId, p.lotId);
    if (!lot) continue;
    const expiresAt = lot.expiresAt && lot.expiresAt < floor ? floor : lot.expiresAt;
    ops.push(deps.repos.credit.lotOp({ ...lot, status: lot.status === 'EXPIRED' ? 'AVAILABLE' : lot.status, remainingInr: lot.remainingInr + p.amountInr, expiresAt, remindedAt: expiresAt !== lot.expiresAt ? undefined : lot.remindedAt }).op);
  }
  return ops;
}

type CreditSettlement = 'REDEEMED' | 'RELEASED' | 'RETURNED';

/**
 * Moves the credit used on an order on: spent when it is paid, back to the customer when it is cancelled unpaid, back
 * after a refund (`fraction` of it for a partial refund, cumulative). Idempotent; never fails the caller.
 */
async function settleCredit(deps: Deps, orderId: string, to: CreditSettlement, actor: Actor, fraction = 1) {
  await quietly('settle', { orderId, to }, () =>
    retrying('settle', async () => {
      const order = await deps.repos.orders.get(orderId);
      const c = order?.credit;
      if (!order || !c) return;
      const now = deps.clock.now().toISOString();
      const account = await deps.repos.credit.account(order.userId, now);
      let next: OrderCredit;
      let ops: WriteOp[] = [];
      let moved: number;
      if (to === 'REDEEMED') {
        if (c.status !== 'RESERVED') return;
        next = { ...c, status: 'REDEEMED' };
        moved = c.amountInr;
        ops.push(deps.repos.credit.accountOp({ ...account, reservedInr: Math.max(0, account.reservedInr - c.amountInr) }, now).op);
      } else if (to === 'RELEASED') {
        if (c.status !== 'RESERVED') return;
        next = { ...c, status: 'RELEASED' };
        moved = c.amountInr;
        ops = await giveBack(deps, order.userId, c.allocations, now);
        ops.push(deps.repos.credit.accountOp({ ...account, reservedInr: Math.max(0, account.reservedInr - c.amountInr), availableInr: account.availableInr + c.amountInr }, now).op);
      } else {
        if (c.status !== 'REDEEMED' && c.status !== 'RETURNED') return;
        const target = fraction >= 1 ? c.amountInr : creditRupees(c.amountInr * fraction);
        moved = target - (c.returnedInr ?? 0);
        if (moved <= 0) return;
        const parts = proportionOf(c.allocations, moved);
        next = { ...c, returnedInr: (c.returnedInr ?? 0) + moved, status: fraction >= 1 ? 'RETURNED' : c.status };
        ops = await giveBack(deps, order.userId, parts, now);
        ops.push(deps.repos.credit.accountOp({ ...account, availableInr: account.availableInr + moved }, now).op);
      }
      const { holdUntil: _hold, ...settled } = next;
      ops.push(deps.repos.orders.saveOp({ ...order, credit: settled }, now).op);
      ops.push(deps.repos.credit.ledgerOp(ledger(order.userId, to, moved, now, actor.id, { orderId, description: `Order ${order.orderNumber}` })));
      await deps.repos.credit.transact(ops);
      await audit(deps, actor, `credit.${to.toLowerCase()}`, { type: 'ORDER', id: orderId, userId: order.userId }, undefined, { amountInr: moved });
    }),
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Earning
// ---------------------------------------------------------------------------------------------------------------

/**
 * The order was paid: credit used on it is spent, and credit earned on it is recorded as pending (1 credit per ₹X of
 * the eligible charges paid, not counting what was paid with credit). It becomes available when the order completes.
 */
export async function onOrderPaid(deps: Deps, orderId: string, actor: Actor) {
  await settleCredit(deps, orderId, 'REDEEMED', actor);
  await quietly('earn', { orderId }, () =>
    retrying('earn', async () => {
      const order = await deps.repos.orders.get(orderId);
      if (!order || order.earning || !order.rewardsBaseInr) return;
      const s = await settingsOf(deps);
      if (!s.enabled) return;
      const amountInr = creditEarned(order.rewardsBaseInr, s);
      if (!amountInr) return;
      const now = deps.clock.now().toISOString();
      const account = await deps.repos.credit.account(order.userId, now);
      const lot: CreditLot = { lotId: `earn-${order.id}`, userId: order.userId, category: 'LOYALTY', amountInr, remainingInr: 0, status: 'PENDING', orderId: order.id, description: `Order ${order.orderNumber}`, createdAt: now, version: 0 };
      await deps.repos.credit.transact([
        deps.repos.credit.newLotOp(lot),
        deps.repos.credit.accountOp({ ...account, pendingInr: account.pendingInr + amountInr }, now).op,
        deps.repos.orders.saveOp({ ...order, earning: { lotId: lot.lotId, amountInr, status: 'PENDING' } }, now).op,
        deps.repos.credit.ledgerOp(ledger(order.userId, 'EARNED_PENDING', amountInr, now, actor.id, { category: 'LOYALTY', lotId: lot.lotId, orderId, description: `Order ${order.orderNumber}` })),
      ]);
    }),
  );
}

/**
 * The order is complete (shipment delivered, purchases received in the locker, gift delivered): credit earned on it
 * becomes available, expiring after the configured days (365). Idempotent; never fails the caller.
 */
export async function onOrderCompleted(deps: Deps, orderId: string, actor: Actor) {
  await quietly('complete', { orderId }, () =>
    retrying('complete', async () => {
      const order = await deps.repos.orders.get(orderId);
      const e = order?.earning;
      if (!order || !e || e.status !== 'PENDING') return;
      const lot = await deps.repos.credit.lot(order.userId, e.lotId);
      if (!lot || lot.status !== 'PENDING') return;
      const s = await settingsOf(deps);
      const now = deps.clock.now().toISOString();
      const left = lot.amountInr - (e.reversedInr ?? 0);
      const expiresAt = addDays(now, s.expiryDays);
      const account = await deps.repos.credit.account(order.userId, now);
      await deps.repos.credit.transact([
        deps.repos.credit.lotOp({ ...lot, status: left > 0 ? 'AVAILABLE' : 'REVERSED', remainingInr: Math.max(0, left), availableAt: now, expiresAt }).op,
        deps.repos.credit.accountOp({ ...account, pendingInr: Math.max(0, account.pendingInr - left), availableInr: account.availableInr + Math.max(0, left), lifetimeEarnedInr: account.lifetimeEarnedInr + Math.max(0, left) }, now).op,
        deps.repos.orders.saveOp({ ...order, earning: { ...e, status: 'AVAILABLE' } }, now).op,
        deps.repos.credit.ledgerOp(ledger(order.userId, 'EARNED', Math.max(0, left), now, actor.id, { category: 'LOYALTY', lotId: lot.lotId, orderId, description: `Order ${order.orderNumber}` })),
      ]);
      if (left > 0) await notify(deps, order.userId, 'CREDIT_EARNED', { amount: inr(left), reason: `order ${order.orderNumber}`, expires: expiresAt.slice(0, 10) }, '/account/rewards/');
    }),
  );
}

/** Takes up to `amountInr` of credit from a customer: from `firstLot` first, then the lots that expire soonest. */
async function takeCredit(deps: Deps, userId: string, amountInr: number, firstLot?: string) {
  const lots = await deps.repos.credit.lots(userId);
  const order = [...lots.filter((l) => l.lotId === firstLot), ...lots.filter((l) => l.lotId !== firstLot).sort((a, b) => (a.expiresAt ?? '9999').localeCompare(b.expiresAt ?? '9999'))];
  const ops: WriteOp[] = [];
  let left = amountInr;
  for (const l of order) {
    if (left <= 0) break;
    if (l.status !== 'AVAILABLE' || l.remainingInr <= 0) continue;
    const take = Math.min(left, l.remainingInr);
    left -= take;
    ops.push(deps.repos.credit.lotOp({ ...l, remainingInr: l.remainingInr - take }).op);
  }
  return { ops, taken: amountInr - left };
}

/**
 * The paid order was refunded (`fraction` of it, cumulative): credit earned on it is taken back in proportion, and
 * credit used on it is given back in proportion. Earned credit already spent is taken from the customer's other
 * credit, never below zero.
 */
export async function onOrderRefunded(deps: Deps, orderId: string, fraction: number, actor: Actor) {
  await settleCredit(deps, orderId, 'RETURNED', actor, fraction);
  await quietly('reverse', { orderId }, () =>
    retrying('reverse', async () => {
      const order = await deps.repos.orders.get(orderId);
      const e = order?.earning;
      if (!order || !e || e.status === 'REVERSED') return;
      const target = fraction >= 1 ? e.amountInr : creditRupees(e.amountInr * fraction);
      const want = target - (e.reversedInr ?? 0);
      if (want <= 0) return;
      const now = deps.clock.now().toISOString();
      const account = await deps.repos.credit.account(order.userId, now);
      const lot = await deps.repos.credit.lot(order.userId, e.lotId);
      const ops: WriteOp[] = [];
      let taken = want;
      let nextAccount: RewardAccount;
      if (e.status === 'PENDING') {
        // Not available yet: the pending amount just shrinks (completion makes the rest available).
        nextAccount = { ...account, pendingInr: Math.max(0, account.pendingInr - want) };
        if (lot && fraction >= 1) ops.push(deps.repos.credit.lotOp({ ...lot, status: 'REVERSED' }).op);
      } else {
        const take = await takeCredit(deps, order.userId, want, e.lotId);
        taken = take.taken;
        ops.push(...take.ops);
        nextAccount = { ...account, availableInr: Math.max(0, account.availableInr - taken) };
      }
      const reversedInr = (e.reversedInr ?? 0) + want;
      ops.push(
        deps.repos.credit.accountOp(nextAccount, now).op,
        deps.repos.orders.saveOp({ ...order, earning: { ...e, reversedInr, status: reversedInr >= e.amountInr ? 'REVERSED' : e.status } }, now).op,
        deps.repos.credit.ledgerOp(ledger(order.userId, 'REVERSED', taken, now, actor.id, { category: 'LOYALTY', lotId: e.lotId, orderId, description: `Refund on order ${order.orderNumber}` })),
      );
      await deps.repos.credit.transact(ops);
      if (taken < want) logger.warn('earned credit only partly taken back: already spent', { orderId, want, taken });
    }),
  );
}

/** The order was cancelled before payment: credit used on it goes back to the customer. */
export const onOrderReleased = (deps: Deps, orderId: string, actor: Actor) => settleCredit(deps, orderId, 'RELEASED', actor);

// ---------------------------------------------------------------------------------------------------------------
// Grants and adjustments
// ---------------------------------------------------------------------------------------------------------------

/**
 * Issues available credit to a customer (a referral reward, a staff adjustment). `lotId` makes it idempotent: a
 * second grant with the same id writes nothing.
 */
export async function grantCredit(
  deps: Deps,
  g: { userId: string; lotId: string; category: CreditCategory; amountInr: number; description: string; expiryDays?: number; orderId?: string; referralId?: string; issuedBy?: string },
  actor: Actor,
  type: LedgerType = 'MANUAL_ADJUSTMENT',
) {
  return retrying('grant', async () => {
    if ((await deps.repos.credit.lot(g.userId, g.lotId))) return undefined;
    const s = await settingsOf(deps);
    const now = deps.clock.now().toISOString();
    const expiresAt = addDays(now, g.expiryDays ?? s.expiryDays);
    const account = await deps.repos.credit.account(g.userId, now);
    const lot: CreditLot = { lotId: g.lotId, userId: g.userId, category: g.category, amountInr: g.amountInr, remainingInr: g.amountInr, status: 'AVAILABLE', orderId: g.orderId, referralId: g.referralId, description: g.description, issuedBy: g.issuedBy, createdAt: now, availableAt: now, expiresAt, version: 0 };
    await deps.repos.credit.transact([
      deps.repos.credit.newLotOp(lot),
      deps.repos.credit.accountOp({ ...account, availableInr: account.availableInr + g.amountInr, lifetimeEarnedInr: account.lifetimeEarnedInr + g.amountInr }, now).op,
      deps.repos.credit.ledgerOp(ledger(g.userId, type, g.amountInr, now, actor.id, { category: g.category, lotId: g.lotId, orderId: g.orderId, description: g.description })),
    ]);
    await notify(deps, g.userId, 'CREDIT_EARNED', { amount: inr(g.amountInr), reason: g.description, expires: expiresAt.slice(0, 10) }, '/account/rewards/');
    return lot;
  });
}

/** Takes back credit granted by `lotId` (a referral reward whose order was refunded), as much as is left. */
export async function revokeGrant(deps: Deps, userId: string, lotId: string, description: string, actor: Actor) {
  await quietly('revoke', { userId, lotId }, () =>
    retrying('revoke', async () => {
      const lot = await deps.repos.credit.lot(userId, lotId);
      if (!lot || lot.status === 'REVERSED') return;
      const now = deps.clock.now().toISOString();
      const account = await deps.repos.credit.account(userId, now);
      const taken = lot.status === 'AVAILABLE' ? lot.remainingInr : 0;
      await deps.repos.credit.transact([
        deps.repos.credit.lotOp({ ...lot, status: 'REVERSED', remainingInr: 0 }).op,
        deps.repos.credit.accountOp({ ...account, availableInr: Math.max(0, account.availableInr - taken) }, now).op,
        deps.repos.credit.ledgerOp(ledger(userId, 'REVERSED', taken, now, actor.id, { category: lot.category, lotId, description })),
      ]);
    }),
  );
}

/**
 * Staff add or remove credit by hand, with a reason the customer sees. Adding creates a lot (service recovery or
 * promotional); removing takes from the lots that expire soonest, never below zero. Above the configured amount
 * (₹2,000) it needs the finance permission.
 */
export const creditAdjustmentInput = z.object({
  direction: z.enum(['ADD', 'REMOVE']),
  /** Paise, whole rupees. */
  amountInr: z.number().int().positive().max(100_000_000).refine((v) => v % 100 === 0, 'Use whole rupees'),
  category: z.enum(['PROMOTIONAL', 'SERVICE_RECOVERY']),
  /** Shown to the customer in their history. */
  reason: z.string().trim().min(3).max(200),
  /** Days until added credit expires (default: the configured expiry). */
  expiryDays: z.number().int().min(7).max(1825).optional(),
});

export async function adjustCredit(
  deps: Deps,
  userId: string,
  body: unknown,
  actor: AdminActor,
  /** The staff member holds the finance permission for large adjustments. */
  allowLarge: boolean,
) {
  const input = parse(creditAdjustmentInput, body);
  const s = await settingsOf(deps);
  if (input.amountInr > s.adjustLimitInr && !allowLarge) {
    throw forbidden(`Adjustments above ${inr(s.adjustLimitInr)} need a finance approver.`);
  }
  await deps.repos.users.getOrThrow(userId, 'Customer');
  if (input.direction === 'ADD') {
    const lot = await grantCredit(deps, { userId, lotId: `adj-${newId()}`, category: input.category, amountInr: input.amountInr, description: input.reason, expiryDays: input.expiryDays, issuedBy: actor.id }, actor);
    await audit(deps, actor, 'credit.adjusted', { type: 'CUSTOMER', id: userId, userId }, undefined, { ...input });
    return lot;
  }
  return retrying('remove', async () => {
    const now = deps.clock.now().toISOString();
    const account = await deps.repos.credit.account(userId, now);
    if (input.amountInr > account.availableInr) throw badRequest(`The customer has ${inr(account.availableInr)} of credit available.`);
    const { ops, taken } = await takeCredit(deps, userId, input.amountInr);
    await deps.repos.credit.transact([
      ...ops,
      deps.repos.credit.accountOp({ ...account, availableInr: account.availableInr - taken }, now).op,
      deps.repos.credit.ledgerOp(ledger(userId, 'REVERSED', taken, now, actor.id, { category: input.category, description: input.reason })),
    ]);
    await audit(deps, actor, 'credit.adjusted', { type: 'CUSTOMER', id: userId, userId }, undefined, { ...input });
    return undefined;
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Expiry, reminders and the nightly check
// ---------------------------------------------------------------------------------------------------------------

/** Daily: expires credit past its date, and reminds customers whose credit expires within the reminder window. */
export async function expireCredit(deps: Deps) {
  const s = await settingsOf(deps);
  const now = deps.clock.now().toISOString();
  const result = { expiredLots: 0, expiredInr: 0, reminded: 0 };
  for (const lot of await deps.repos.credit.expiringLots(now)) {
    if (!lot.expiresAt || lot.expiresAt > now) continue;
    await quietly('expire', { lotId: lot.lotId }, () =>
      retrying('expire', async () => {
        const fresh = await deps.repos.credit.lot(lot.userId, lot.lotId);
        if (!fresh || fresh.status !== 'AVAILABLE' || fresh.remainingInr <= 0 || !fresh.expiresAt || fresh.expiresAt > now) return;
        const account = await deps.repos.credit.account(lot.userId, now);
        await deps.repos.credit.transact([
          deps.repos.credit.lotOp({ ...fresh, status: 'EXPIRED', remainingInr: 0 }).op,
          deps.repos.credit.accountOp({ ...account, availableInr: Math.max(0, account.availableInr - fresh.remainingInr) }, now).op,
          deps.repos.credit.ledgerOp(ledger(lot.userId, 'EXPIRED', fresh.remainingInr, now, 'system:credit-expiry', { category: fresh.category, lotId: fresh.lotId, description: fresh.description })),
        ]);
        result.expiredLots++;
        result.expiredInr += fresh.remainingInr;
      }),
    );
  }

  // Reminders: one message per customer, for the credit expiring in the window that hasn't been reminded yet.
  const soon = (await deps.repos.credit.expiringLots(addDays(now, s.expiryReminderDays))).filter((l) => !l.remindedAt && l.expiresAt && l.expiresAt > now);
  const byUser = new Map<string, CreditLot[]>();
  for (const l of soon) byUser.set(l.userId, [...(byUser.get(l.userId) ?? []), l]);
  for (const [userId, lots] of byUser) {
    await quietly('remind', { userId }, async () => {
      const total = lots.reduce((sum, l) => sum + l.remainingInr, 0);
      const first = lots.map((l) => l.expiresAt!).sort()[0]!;
      await notify(deps, userId, 'CREDIT_EXPIRING', { amount: inr(total), expires: first.slice(0, 10) }, '/account/rewards/');
      for (const l of lots) await retrying('reminded', async () => {
        const fresh = await deps.repos.credit.lot(userId, l.lotId);
        if (fresh && !fresh.remindedAt) await deps.repos.credit.transact([deps.repos.credit.lotOp({ ...fresh, remindedAt: now }).op]);
      });
      result.reminded++;
    });
  }
  return result;
}

/**
 * Daily: e-mails the alert addresses when credit issued this calendar month (earned, referral rewards, manual
 * additions) has passed the configured amount. Repeats each day while it stays above, so it isn't missed.
 */
export async function alertCreditIssued(deps: Deps) {
  const s = await settingsOf(deps);
  if (!s.monthlyIssueAlertInr) return { alerted: false };
  const now = deps.clock.now().toISOString();
  const issued = (await deps.repos.credit.ledgerBetween(`${now.slice(0, 7)}-01`, now))
    .filter((e) => e.type === 'EARNED' || e.type === 'MANUAL_ADJUSTMENT')
    .reduce((sum, e) => sum + e.amountInr, 0);
  if (issued <= s.monthlyIssueAlertInr) return { alerted: false, issuedInr: issued };
  const config = await deps.repos.config.get();
  for (const to of config.enquiryAlertEmails) {
    await quietly('alert', { to }, () => deps.email.send({ to, subject: `[RootsLocker] Credit issued this month: ${inr(issued)}`, text: `RootsLocker Credit issued so far in ${now.slice(0, 7)} is ${inr(issued)}, above the alert amount of ${inr(s.monthlyIssueAlertInr)}.\nSee Admin → RootsLocker Credit.` }));
  }
  return { alerted: true, issuedInr: issued };
}

/**
 * Nightly: checks every account's cached available and pending totals against its lots, and repairs a difference
 * (logged and alerted, since it means a write went wrong).
 */
export async function reconcileCredit(deps: Deps) {
  const now = deps.clock.now().toISOString();
  const result = { accounts: 0, repaired: 0 };
  for (const a of await deps.repos.credit.allAccounts()) {
    result.accounts++;
    const lots = await deps.repos.credit.lots(a.userId);
    const availableInr = lots.filter((l) => l.status === 'AVAILABLE').reduce((s, l) => s + l.remainingInr, 0);
    const pendingInr = lots.filter((l) => l.status === 'PENDING').reduce((s, l) => s + l.amountInr, 0);
    if (availableInr === a.availableInr && pendingInr === a.pendingInr) continue;
    logger.error('credit balance differs from its lots: repaired', { userId: a.userId, cached: { available: a.availableInr, pending: a.pendingInr }, lots: { availableInr, pendingInr } });
    await quietly('repair', { userId: a.userId }, () => retrying('repair', async () => {
      const fresh = await deps.repos.credit.account(a.userId, now);
      await deps.repos.credit.transact([deps.repos.credit.accountOp({ ...fresh, availableInr, pendingInr }, now).op]);
    }));
    result.repaired++;
  }
  return result;
}

// ---------------------------------------------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------------------------------------------

/** The customer's wallet: totals, what expires soon, history and the rules. */
export async function myRewards(deps: Deps, userId: string) {
  const s = await settingsOf(deps);
  const now = deps.clock.now().toISOString();
  const account = await deps.repos.credit.account(userId, now);
  const lots = await deps.repos.credit.lots(userId);
  const windowEnd = addDays(now, s.expiryReminderDays);
  const expiring = lots.filter((l) => l.status === 'AVAILABLE' && l.remainingInr > 0 && l.expiresAt && l.expiresAt <= windowEnd);
  const history = await deps.repos.credit.ledger(userId, 100);
  return {
    enabled: s.enabled,
    availableInr: account.availableInr,
    pendingInr: account.pendingInr,
    reservedInr: account.reservedInr,
    expiringSoon: expiring.length ? { amountInr: expiring.reduce((sum, l) => sum + l.remainingInr, 0), firstDate: expiring.map((l) => l.expiresAt!).sort()[0] } : undefined,
    lots: lots.filter((l) => l.status === 'AVAILABLE' && l.remainingInr > 0).sort((a, b) => (a.expiresAt ?? '').localeCompare(b.expiresAt ?? '')),
    // The reservation and its settlement are internal steps: the customer sees credit used, given back, earned, expired.
    history: history.items.filter((e) => e.type !== 'RESERVED' && e.amountInr > 0),
    rules: { inrPerCredit: s.inrPerCredit, minRedeemInr: s.minRedeemInr, maxRedeemPct: s.maxRedeemPct, expiryDays: s.expiryDays },
  };
}

/** Staff view of one customer's credit. */
export async function customerRewards(deps: Deps, userId: string) {
  const now = deps.clock.now().toISOString();
  await deps.repos.users.getOrThrow(userId, 'Customer');
  const account = await deps.repos.credit.account(userId, now);
  const lots = (await deps.repos.credit.lots(userId)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const ledgerPage = await deps.repos.credit.ledger(userId, 200);
  return { account, lots, ledger: ledgerPage.items };
}

/**
 * Finance reports: credit outstanding (the liability) by expiry month, pending credit, and what was issued, spent,
 * given back and expired in each month of a period.
 */
export async function creditReport(deps: Deps, from: string, to: string) {
  const outstanding = new Map<string, number>();
  for (const l of await deps.repos.credit.expiringLots()) {
    const month = (l.expiresAt ?? '').slice(0, 7) || 'none';
    outstanding.set(month, (outstanding.get(month) ?? 0) + l.remainingInr);
  }
  const accounts = await deps.repos.credit.allAccounts();
  const months = new Map<string, Record<string, number>>();
  for (const e of await deps.repos.credit.ledgerBetween(from, to)) {
    const m = e.createdAt.slice(0, 7);
    const row = months.get(m) ?? { issuedInr: 0, redeemedInr: 0, returnedInr: 0, expiredInr: 0, reversedInr: 0 };
    if (e.type === 'EARNED' || e.type === 'MANUAL_ADJUSTMENT') row.issuedInr! += e.amountInr;
    if (e.type === 'REDEEMED') row.redeemedInr! += e.amountInr;
    if (e.type === 'RETURNED' || e.type === 'RELEASED') row.returnedInr! += e.amountInr;
    if (e.type === 'EXPIRED') row.expiredInr! += e.amountInr;
    if (e.type === 'REVERSED') row.reversedInr! += e.amountInr;
    months.set(m, row);
  }
  return {
    outstandingByExpiryMonth: [...outstanding.entries()].sort().map(([month, amountInr]) => ({ month, amountInr })),
    outstandingInr: [...outstanding.values()].reduce((a, b) => a + b, 0),
    pendingInr: accounts.reduce((s, a) => s + a.pendingInr, 0),
    reservedInr: accounts.reduce((s, a) => s + a.reservedInr, 0),
    customersWithCredit: accounts.filter((a) => a.availableInr > 0).length,
    months: [...months.entries()].sort().map(([month, row]) => ({ month, ...row })),
  };
}
