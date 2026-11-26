import {
  OFFER_CODE_PATTERN,
  chooseOffer,
  convertFromInr,
  evaluateOffer,
  normalizeOfferCode,
  offerRejectionMessage,
  orderTotalInr,
  type Offer,
  type OfferCandidate,
  type OfferCodeStatus,
  type OfferPreview,
  type OfferUsage,
  type Order,
  type OrderOffer,
  type QuotationLine,
  type TransactionType,
} from '@rootslocker/shared';
import type { WriteOp } from '../data/store';
import { AppError, conflict } from '../lib/errors';
import { logger } from '../lib/logger';
import { audit } from '../services/audit';
import type { Actor, Deps } from '../services/context';
import type { OfferClaim } from './repository';

/** What checkout knows about the order being placed. */
export interface OfferCheckout {
  userId: string;
  orderType: TransactionType;
  lines: Pick<QuotationLine, 'code' | 'amount'>[];
  /** Customer's country (ISO code). */
  destination?: string;
}

const PAID_ORDER_STATUSES = new Set(['PAID', 'FULFILLING', 'COMPLETED', 'REFUNDED']);

async function isFirstOrder(deps: Deps, userId: string) {
  return !(await deps.repos.orders.listAllByOwner(userId)).some((o) => PAID_ORDER_STATUSES.has(o.status));
}

const labelFor = (o: Offer) => (o.code ? `Offer ${o.code}` : o.name);

interface Resolution {
  best?: OfferCandidate;
  codeStatus?: OfferCodeStatus;
  claims: Map<string, OfferClaim[]>;
}

/** Evaluates the customer's code (if any) and every active automatic offer, and picks the one that applies. */
async function resolve(deps: Deps, ctx: OfferCheckout, code?: string): Promise<Resolution> {
  const now = deps.clock.now();
  const first = await isFirstOrder(deps, ctx.userId);
  const claims = new Map<string, OfferClaim[]>();
  const evaluate = async (offer: Offer): Promise<OfferCandidate> => {
    const mine = await deps.repos.offers.claimsFor(offer.id, ctx.userId);
    claims.set(offer.id, mine);
    return { offer, evaluation: evaluateOffer(offer, { ...ctx, now, isFirstOrder: first, customerUses: mine.length }) };
  };

  let entered: string | undefined;
  let codeCandidate: OfferCandidate | undefined;
  if (code?.trim()) {
    entered = normalizeOfferCode(code);
    const offer = OFFER_CODE_PATTERN.test(entered) ? await deps.repos.offers.findByCode(entered) : undefined;
    if (offer) codeCandidate = await evaluate(offer);
  }
  const autos = (await deps.repos.offers.listByStatus('ACTIVE', { limit: 500 })).items.filter((o) => o.automatic && o.id !== codeCandidate?.offer.id);
  const automatic = await Promise.all(autos.map(evaluate));
  const best = chooseOffer(codeCandidate, automatic);

  let codeStatus: OfferCodeStatus | undefined;
  if (entered !== undefined) {
    if (!codeCandidate) codeStatus = { code: entered, ok: false, reason: 'NOT_FOUND', message: offerRejectionMessage('NOT_FOUND') };
    else if (!codeCandidate.evaluation.ok) codeStatus = { code: entered, ok: false, reason: codeCandidate.evaluation.reason, message: offerRejectionMessage(codeCandidate.evaluation.reason, codeCandidate.offer) };
    else codeStatus = { code: entered, ok: true, betterOfferApplied: best?.offer.id !== codeCandidate.offer.id };
  }
  return { best, codeStatus, claims };
}

const discountOf = (c?: OfferCandidate) => (c?.evaluation.ok ? c.evaluation.discountInr : 0);

/** What the customer will pay: shown on the quotation and checkout screens before they confirm. */
export async function previewOffer(deps: Deps, ctx: OfferCheckout, code?: string): Promise<OfferPreview> {
  const { best, codeStatus } = await resolve(deps, ctx, code);
  const totalInr = orderTotalInr(ctx.lines);
  const discountInr = discountOf(best);
  return {
    totalInr,
    discountInr,
    payableInr: totalInr - discountInr,
    ...(best ? { applied: { offerId: best.offer.id, code: best.offer.code, name: best.offer.name, description: best.offer.description, label: labelFor(best.offer), automatic: codeStatus?.code !== best.offer.code, discountInr } } : {}),
    ...(codeStatus ? { codeStatus } : {}),
  };
}

/** The offer as it will be written on the order, before the order's currency is known. */
export type OfferDraft = Omit<OrderOffer, 'discountAmount' | 'status'>;

/**
 * Takes an offer's discount off an order built at full price. The amount charged is converted at the order's own
 * locked exchange rate, so the discount never moves with the market.
 */
export function withOffer(order: Order, draft: OfferDraft | undefined): Order {
  if (!draft) return order;
  const discountAmount = Math.min(order.amount.amount, convertFromInr(draft.discountInr, order.amount.currency, order.exchangeRate));
  return {
    ...order,
    baseAmountInr: order.baseAmountInr - draft.discountInr,
    amount: { ...order.amount, amount: order.amount.amount - discountAmount },
    offer: { ...draft, discountAmount, status: 'RESERVED' },
  };
}

const ATTEMPTS = 3;

/**
 * Places an order with the best offer that applies, as one all-or-nothing write: the order (and whatever checkout
 * saves with it), the offer's usage counters and the customer's claim. If two checkouts race for the last use, one
 * write fails its condition and is retried against the new counts, so limits and budgets always hold.
 *
 * - A code that does not apply is refused with the reason, rather than silently dropped.
 * - `expectedDiscountInr` is the discount the customer was shown; if it changed, nothing is written.
 */
export async function placeOrderWithOffer<R extends { order: Order }>(
  deps: Deps,
  ctx: OfferCheckout,
  opts: { code?: string; expectedDiscountInr?: number },
  build: (offer: OfferDraft | undefined) => { result: R; ops: WriteOp[] },
): Promise<R> {
  for (let attempt = 1; ; attempt++) {
    const { best, codeStatus, claims } = await resolve(deps, ctx, opts.code);
    if (codeStatus && !codeStatus.ok) throw new AppError(400, 'OFFER_NOT_APPLICABLE', codeStatus.message, { reason: codeStatus.reason });
    const discountInr = discountOf(best);
    if (opts.expectedDiscountInr !== undefined && opts.expectedDiscountInr !== discountInr) {
      throw new AppError(409, 'OFFER_CHANGED', 'The discount on this order changed. Please review the total again.');
    }
    const draft: OfferDraft | undefined = best
      ? { offerId: best.offer.id, code: best.offer.code, name: best.offer.name, label: labelFor(best.offer), automatic: codeStatus?.code !== best.offer.code, discountInr }
      : undefined;
    const { result, ops } = build(draft);
    const offerOps: WriteOp[] = [];
    if (best) {
      const now = deps.clock.now().toISOString();
      const usage: OfferUsage = { ...best.offer.usage, reserved: best.offer.usage.reserved + 1, reservedDiscountInr: best.offer.usage.reservedDiscountInr + discountInr };
      offerOps.push(deps.repos.offers.saveOp({ ...best.offer, usage }, now).op);
      const taken = new Set((claims.get(best.offer.id) ?? []).map((c) => c.slot));
      let slot = 0;
      while (taken.has(slot)) slot++;
      offerOps.push(deps.repos.offers.claimPutOp({ offerId: best.offer.id, userId: ctx.userId, slot, orderId: result.order.id, status: 'RESERVED', at: now }, { mustNotExist: true }));
    }
    try {
      await deps.repos.offers.transact([...ops, ...offerOps]);
      return result;
    } catch (err) {
      if ((err as Error).name !== 'VersionConflictError') throw err;
      if (attempt >= ATTEMPTS) throw conflict('Something changed while your order was being placed. Please try again.');
    }
  }
}

/**
 * Moves an order's offer use out of "reserved": spent when the order is paid, given back when it is cancelled. Safe to
 * call more than once (the browser confirmation and the payment webhook can both arrive); it never fails the caller.
 */
async function settle(deps: Deps, orderId: string, to: 'REDEEMED' | 'RELEASED', actor: Actor): Promise<void> {
  try {
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      const order = await deps.repos.orders.get(orderId);
      if (!order?.offer || order.offer.status !== 'RESERVED') return;
      const now = deps.clock.now().toISOString();
      const d = order.offer.discountInr;
      const ops: WriteOp[] = [deps.repos.orders.saveOp({ ...order, offer: { ...order.offer, status: to } }, now).op];
      const offer = await deps.repos.offers.get(order.offer.offerId);
      if (offer) {
        const u = offer.usage;
        const usage: OfferUsage =
          to === 'REDEEMED'
            ? { reserved: Math.max(0, u.reserved - 1), reservedDiscountInr: Math.max(0, u.reservedDiscountInr - d), redeemed: u.redeemed + 1, redeemedDiscountInr: u.redeemedDiscountInr + d }
            : { ...u, reserved: Math.max(0, u.reserved - 1), reservedDiscountInr: Math.max(0, u.reservedDiscountInr - d) };
        ops.push(deps.repos.offers.saveOp({ ...offer, usage }, now).op);
        const claim = (await deps.repos.offers.claimsFor(offer.id, order.userId)).find((c) => c.orderId === order.id);
        if (claim) ops.push(to === 'REDEEMED' ? deps.repos.offers.claimPutOp({ ...claim, status: 'REDEEMED', at: now }, { mustNotExist: false }) : deps.repos.offers.claimDeleteOp(claim));
      }
      try {
        await deps.repos.offers.transact(ops);
        await audit(deps, actor, to === 'REDEEMED' ? 'offer.redeemed' : 'offer.released', { type: 'OFFER', id: order.offer.offerId, userId: order.userId }, undefined, { orderId, discountInr: d });
        return;
      } catch (err) {
        if ((err as Error).name !== 'VersionConflictError') throw err;
      }
    }
    logger.warn('offer use not settled after retries', { orderId, to });
  } catch (err) {
    logger.error('offer use not settled', { orderId, to, err });
  }
}

/** The order was paid: its offer use is spent. */
export const commitOffer = (deps: Deps, orderId: string, actor: Actor) => settle(deps, orderId, 'REDEEMED', actor);

/** The order was cancelled before payment: its offer use is given back. */
export const releaseOffer = (deps: Deps, orderId: string, actor: Actor) => settle(deps, orderId, 'RELEASED', actor);
