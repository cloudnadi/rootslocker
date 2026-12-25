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
  type OfferRejection,
  type OfferPreview,
  type OfferUsage,
  type Order,
  type OrderOffer,
  type PersonalOfferCode,
  type PlatformConfig,
  type QuotationLine,
  type TaxContext,
  type TransactionType,
  discountTaxReliefInr,
} from '@rootslocker/shared';
import type { WriteOp } from '../data/store';
import { AppError, conflict } from '../lib/errors';
import { logger } from '../lib/logger';
import { audit } from '../services/audit';
import type { Actor, Deps } from '../services/context';
import type { OfferClaim } from './repository';
import { planCredit, type CreditDraft } from './credit';
import { newYearOfferFor } from './new-year';
import { isReferralCode, referralCandidate, referralCreateOp, referrerFor } from './referrals';

/** What checkout knows about the order being placed. */
export interface OfferCheckout {
  userId: string;
  orderType: TransactionType;
  /** The shopping request or shipment the order is for (quotations): the New Year offer goes by when the request was made. */
  subjectId?: string;
  lines: (Pick<QuotationLine, 'code' | 'amount'> & { label?: string })[];
  /** Who the order is for, for GST: with it, a discount on a quotation that charges GST also takes off the GST on it. */
  tax?: TaxContext;
  /** Customer's country (ISO code). */
  destination?: string;
  /** The latest the offer may be held for an unpaid order (e.g. the quotation's validity). */
  holdEndsBy?: string;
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
  /** The personal code the customer entered, when it is one (and still unused). */
  personal?: PersonalOfferCode;
  /** A referral code entered at checkout: the referral is recorded with the order. */
  referralCode?: string;
}

/** Evaluates the customer's code (if any) and every active automatic offer, and picks the one that applies. */
async function resolve(deps: Deps, ctx: OfferCheckout, code?: string, noOffers = false): Promise<Resolution> {
  if (noOffers) return { claims: new Map() };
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
  let personal: PersonalOfferCode | undefined;
  let referralRejected = false;
  if (code?.trim()) {
    entered = normalizeOfferCode(code);
    const found = OFFER_CODE_PATTERN.test(entered) ? await deps.repos.offers.lookupCode(entered) : undefined;
    if (found) {
      codeCandidate = await evaluate(found.offer);
      if (found.personal) {
        // A personal code works once: held by an unpaid order or spent on a paid one, it no longer applies.
        const p = found.personal;
        // A code sent to one customer (welcome codes) works only for them, and only until its own expiry.
        const blocked: OfferRejection | undefined =
          p.assignedTo && p.assignedTo !== ctx.userId ? 'NOT_YOURS'
          : p.status !== 'AVAILABLE' ? 'CODE_USED'
          : !found.offer.personalCodes ? 'NOT_ACTIVE'
          : p.expiresAt && now.toISOString() > p.expiresAt ? 'CODE_EXPIRED'
          : undefined;
        if (blocked) codeCandidate = { offer: found.offer, evaluation: { ok: false, reason: blocked } };
        else personal = p;
      }
    }
  }

  // The referral discount: automatic for a customer with a pending referral, or for a referral code typed here.
  const typedReferral = entered && !codeCandidate && isReferralCode(entered) ? entered : undefined;
  const referral = await referralCandidate(deps, ctx, typedReferral);
  let referralCand: OfferCandidate | undefined;
  if (referral.rejected) referralRejected = true;
  else if (referral.offer) {
    const c = await evaluate(referral.offer);
    referralCand = referral.tooSmall && c.evaluation.ok ? { offer: referral.offer, evaluation: { ok: false, reason: 'NOT_ELIGIBLE' } } : c;
    if (typedReferral) codeCandidate = referralCand;
  }

  const autos = (await deps.repos.offers.listByStatus('ACTIVE', { limit: 500 })).items.filter((o) => o.automatic && !o.system && o.id !== codeCandidate?.offer.id);
  const automatic = await Promise.all(autos.map(evaluate));
  if (referralCand && !typedReferral) automatic.push(referralCand);
  const newYear = await newYearOfferFor(deps, ctx);
  if (newYear) automatic.push(await evaluate(newYear));
  const best = chooseOffer(codeCandidate, automatic);

  let codeStatus: OfferCodeStatus | undefined;
  if (entered !== undefined) {
    if (referralRejected) codeStatus = { code: entered, ok: false, reason: 'REFERRAL_NOT_ALLOWED', message: offerRejectionMessage('REFERRAL_NOT_ALLOWED') };
    else if (!codeCandidate) codeStatus = { code: entered, ok: false, reason: 'NOT_FOUND', message: offerRejectionMessage('NOT_FOUND') };
    else if (!codeCandidate.evaluation.ok) codeStatus = { code: entered, ok: false, reason: codeCandidate.evaluation.reason, message: offerRejectionMessage(codeCandidate.evaluation.reason, codeCandidate.offer) };
    else codeStatus = { code: entered, ok: true, betterOfferApplied: best?.offer.id !== codeCandidate.offer.id };
  }
  return {
    best,
    codeStatus,
    claims,
    personal: personal && best?.offer.id === personal.offerId && codeCandidate?.offer.id === best.offer.id ? personal : undefined,
    referralCode: typedReferral && referral.enteredCode && best?.offer.system === 'REFERRAL' ? referral.enteredCode : undefined,
  };
}

const discountOf = (c?: OfferCandidate) => (c?.evaluation.ok ? c.evaluation.discountInr : 0);

/** The GST the discount takes off: GST is charged on the value after the discount (only where the lines charge GST). */
function taxReliefOf(config: Pick<PlatformConfig, 'gst'>, ctx: OfferCheckout, best: OfferCandidate | undefined, discountInr: number): number {
  if (!best || !discountInr || !ctx.tax) return 0;
  const lines = ctx.lines.map((l) => ({ code: l.code, description: l.label ?? '', amount: l.amount }));
  return discountTaxReliefInr(lines, { code: 'DISCOUNT', description: labelFor(best.offer), amount: -discountInr, appliesTo: best.offer.eligibleLineCodes }, config.gst, ctx.tax);
}

/** What the customer will pay: shown on the quotation and checkout screens before they confirm. `noOffers`: at full price (staff approving for a customer who paid it). */
export async function previewOffer(deps: Deps, ctx: OfferCheckout, code?: string, noOffers = false): Promise<OfferPreview> {
  const { best, codeStatus, personal } = await resolve(deps, ctx, code, noOffers);
  const totalInr = orderTotalInr(ctx.lines);
  const discountInr = discountOf(best);
  const taxReliefInr = taxReliefOf(await deps.repos.config.get(), ctx, best, discountInr);
  const shownCode = personal ? personal.code : best?.offer.code;
  return {
    totalInr,
    discountInr,
    ...(taxReliefInr ? { taxReliefInr } : {}),
    payableInr: totalInr - discountInr - taxReliefInr,
    ...(best ? { applied: { offerId: best.offer.id, code: shownCode, name: best.offer.name, description: best.offer.description, label: personal ? `Offer ${personal.code}` : labelFor(best.offer), automatic: !(codeStatus?.ok && !codeStatus.betterOfferApplied), discountInr } } : {}),
    ...(codeStatus ? { codeStatus } : {}),
  };
}

/** The offer as it will be written on the order, before the order's currency is known. */
export type OfferDraft = Omit<OrderOffer, 'discountAmount' | 'status'>;

/** Credit decided at checkout: what to take off (if any) and the eligible charges the order earns credit on. */
export interface CheckoutCredit {
  draft?: CreditDraft;
  earnableInr: number;
}

/**
 * Takes an offer's discount off an order built at full price. The amount charged is converted at the order's own
 * locked exchange rate, so the discount never moves with the market.
 */
export function withOffer(order: Order, draft: OfferDraft | undefined): Order {
  if (!draft) return order;
  const offInr = draft.discountInr + (draft.taxReliefInr ?? 0);
  const discountAmount = Math.min(order.amount.amount, convertFromInr(offInr, order.amount.currency, order.exchangeRate));
  return {
    ...order,
    baseAmountInr: order.baseAmountInr - offInr,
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
 * - `noOffers` places the order at full price, without even an automatic offer (staff only).
 */
export async function placeOrderWithOffer<R extends { order: Order }>(
  deps: Deps,
  ctx: OfferCheckout,
  opts: { code?: string; expectedDiscountInr?: number; creditInr?: number; noOffers?: boolean },
  build: (offer: OfferDraft | undefined, credit: CheckoutCredit) => { result: R; ops: WriteOp[] },
): Promise<R> {
  const config = await deps.repos.config.get();
  for (let attempt = 1; ; attempt++) {
    const { best, codeStatus, claims, personal, referralCode } = await resolve(deps, ctx, opts.code, opts.noOffers);
    if (codeStatus && !codeStatus.ok) throw new AppError(400, 'OFFER_NOT_APPLICABLE', codeStatus.message, { reason: codeStatus.reason });
    const discountInr = discountOf(best);
    if (opts.expectedDiscountInr !== undefined && opts.expectedDiscountInr !== discountInr) {
      throw new AppError(409, 'OFFER_CHANGED', 'The discount on this order changed. Please review the total again.');
    }
    const nowDate = deps.clock.now();
    const holdUntil = [new Date(nowDate.getTime() + config.offerHoldHours * 3_600_000).toISOString(), ...(ctx.holdEndsBy && ctx.holdEndsBy > nowDate.toISOString() ? [ctx.holdEndsBy] : [])].sort()[0]!;
    const taxReliefInr = taxReliefOf(config, ctx, best, discountInr);
    const gst = best ? { eligibleLineCodes: best.offer.eligibleLineCodes, ...(taxReliefInr ? { taxReliefInr } : {}) } : {};
    const draft: OfferDraft | undefined = best
      ? personal
        ? { offerId: best.offer.id, code: personal.code, name: best.offer.name, label: `Offer ${personal.code}`, automatic: false, personalCode: true, discountInr, holdUntil, ...gst }
        : { offerId: best.offer.id, code: best.offer.code, name: best.offer.name, label: labelFor(best.offer), automatic: !(codeStatus?.ok && !codeStatus.betterOfferApplied), discountInr, holdUntil, ...gst }
      : undefined;
    // RootsLocker Credit comes off after the offer, on what is left of the eligible charges.
    const credit = await planCredit(deps, ctx, discountInr, opts.creditInr ?? 0, deps.clock.now().toISOString());
    const { result, ops } = build(draft, { draft: credit.draft && { ...credit.draft, holdUntil }, earnableInr: credit.earnableInr });
    const offerOps: WriteOp[] = [...credit.ops(result.order.id, result.order.orderNumber)];
    if (best) {
      const now = deps.clock.now().toISOString();
      const usage: OfferUsage = { ...best.offer.usage, reserved: best.offer.usage.reserved + 1, reservedDiscountInr: best.offer.usage.reservedDiscountInr + discountInr };
      offerOps.push(deps.repos.offers.saveOp({ ...best.offer, usage }, now).op);
      const taken = new Set((claims.get(best.offer.id) ?? []).map((c) => c.slot));
      let slot = 0;
      while (taken.has(slot)) slot++;
      offerOps.push(deps.repos.offers.claimPutOp({ offerId: best.offer.id, userId: ctx.userId, slot, orderId: result.order.id, status: 'RESERVED', at: now }, { mustNotExist: true }));
      // The personal code is taken in the same write: if another order took it first, the write fails and is re-checked.
      if (personal) offerOps.push(deps.repos.offers.personalCodeSaveOp({ ...personal, status: 'RESERVED', orderId: result.order.id, userId: ctx.userId, usedAt: now }).op);
      // A referral code typed at checkout records the referral with the order (once per customer).
      if (referralCode) {
        const referrerId = await referrerFor(deps, referralCode);
        if (referrerId) offerOps.push(referralCreateOp(deps, referrerId, ctx.userId, referralCode, now));
      }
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

type Settlement = 'REDEEMED' | 'RELEASED' | 'RETURNED';

/** Which status an order's offer must have for a settlement to apply. */
const SETTLES_FROM: Record<Settlement, OrderOffer['status']> = { REDEEMED: 'RESERVED', RELEASED: 'RESERVED', RETURNED: 'REDEEMED' };

/** New usage counters after a settlement of a use worth `d` paise. */
function settledUsage(u: OfferUsage, to: Settlement, d: number): OfferUsage {
  const lessReserved = { reserved: Math.max(0, u.reserved - 1), reservedDiscountInr: Math.max(0, u.reservedDiscountInr - d) };
  if (to === 'REDEEMED') return { ...lessReserved, redeemed: u.redeemed + 1, redeemedDiscountInr: u.redeemedDiscountInr + d };
  if (to === 'RELEASED') return { ...u, ...lessReserved };
  return { ...u, redeemed: Math.max(0, u.redeemed - 1), redeemedDiscountInr: Math.max(0, u.redeemedDiscountInr - d) };
}

const AUDIT_ACTION: Record<Settlement, string> = { REDEEMED: 'offer.redeemed', RELEASED: 'offer.released', RETURNED: 'offer.returned' };

/**
 * Moves an order's offer use on: spent when the order is paid, given back when it is cancelled unpaid, or given back
 * after a full refund. Safe to call more than once (the browser confirmation and the payment webhook can both
 * arrive); it never fails the caller.
 */
async function settle(deps: Deps, orderId: string, to: Settlement, actor: Actor): Promise<void> {
  try {
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      const order = await deps.repos.orders.get(orderId);
      if (!order?.offer || order.offer.status !== SETTLES_FROM[to]) return;
      const offer = await deps.repos.offers.get(order.offer.offerId);
      // A refund gives the use back only when the offer says so (single-use codes can be set to stay spent).
      if (to === 'RETURNED' && offer?.returnOnRefund === false) return;
      const now = deps.clock.now().toISOString();
      const d = order.offer.discountInr;
      const { holdUntil: _hold, ...rest } = order.offer;
      const ops: WriteOp[] = [deps.repos.orders.saveOp({ ...order, offer: { ...rest, status: to } }, now).op];
      if (offer) {
        ops.push(deps.repos.offers.saveOp({ ...offer, usage: settledUsage(offer.usage, to, d) }, now).op);
        const claim = (await deps.repos.offers.claimsFor(offer.id, order.userId)).find((c) => c.orderId === order.id);
        if (claim) ops.push(to === 'REDEEMED' ? deps.repos.offers.claimPutOp({ ...claim, status: 'REDEEMED', at: now }, { mustNotExist: false }) : deps.repos.offers.claimDeleteOp(claim));
      }
      if (order.offer.personalCode && order.offer.code) {
        const pc = await deps.repos.offers.getPersonalCode(order.offer.code);
        if (pc && pc.orderId === order.id) {
          const next: PersonalOfferCode = to === 'REDEEMED' ? { ...pc, status: 'REDEEMED' } : { ...pc, status: 'AVAILABLE', orderId: undefined, userId: undefined, usedAt: undefined };
          ops.push(deps.repos.offers.personalCodeSaveOp(next).op);
        }
      }
      try {
        await deps.repos.offers.transact(ops);
        await audit(deps, actor, AUDIT_ACTION[to], { type: 'OFFER', id: order.offer.offerId, userId: order.userId }, undefined, { orderId, discountInr: d, ...(order.offer.personalCode ? { code: order.offer.code } : {}) });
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

/** The paid order was fully refunded: its offer use is given back, unless the offer keeps refunded uses spent. */
export const returnOffer = (deps: Deps, orderId: string, actor: Actor) => settle(deps, orderId, 'RETURNED', actor);
