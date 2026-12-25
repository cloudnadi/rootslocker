import type { TransactionType } from '../statuses';
import type { BaseEntity, Order, QuotationLine, QuotationLineCode } from '../types';

/**
 * Offers: discount codes and automatic offers (Customer Benefits Platform, Phase 1).
 *
 * Everything here is pure, so the rules can be tested without a database: which charges an offer applies to, whether a
 * customer and order qualify, how much the discount is, and which single offer wins when both a code and an automatic
 * offer apply. The backend benefits module (backend/src/benefits) stores offers and counts their use.
 *
 * Amounts are INR minor units (paise), like quotation lines.
 */

export const OFFER_STATUSES = ['ACTIVE', 'PAUSED'] as const;
export type OfferStatus = (typeof OFFER_STATUSES)[number];

/** Charges an offer may apply to. Taxes and discounts never can. */
export const OFFER_LINE_CODES = ['PRODUCT', 'SERVICE_FEE', 'DOMESTIC_SHIPPING', 'HANDLING', 'PACKAGING', 'STORAGE', 'INTERNATIONAL_SHIPPING', 'OTHER'] as const satisfies readonly QuotationLineCode[];
export type OfferLineCode = (typeof OFFER_LINE_CODES)[number];

/**
 * By default an offer applies to RootsLocker's own fees only. Product value and carrier charges are passed on to sellers
 * and carriers, so an offer covers them only when the admin chooses those charges explicitly.
 */
export const DEFAULT_OFFER_LINE_CODES: OfferLineCode[] = ['SERVICE_FEE', 'HANDLING', 'PACKAGING', 'STORAGE'];

/** Order types an offer can be limited to (empty list = all). */
export const OFFER_ORDER_TYPES = ['PERSONAL_SHOPPING', 'INTERNATIONAL_SHIPPING', 'STORE_ORDER', 'GIFT_HAMPER'] as const satisfies readonly TransactionType[];
export type OfferOrderType = (typeof OFFER_ORDER_TYPES)[number];

export type OfferBenefit =
  /** % off the eligible charges, optionally capped. 100% off one kind of charge makes it free. */
  | { type: 'PERCENT'; percent: number; maxDiscountInr?: number }
  /** A fixed amount off, never more than the eligible charges. */
  | { type: 'FIXED'; amountInr: number };

export interface OfferUsage {
  /** Uses held by unpaid orders. */
  reserved: number;
  /** Uses on paid orders. */
  redeemed: number;
  reservedDiscountInr: number;
  redeemedDiscountInr: number;
}

export const EMPTY_OFFER_USAGE: OfferUsage = { reserved: 0, redeemed: 0, reservedDiscountInr: 0, redeemedDiscountInr: 0 };

export interface Offer extends BaseEntity {
  name: string;
  /** Shown to the customer under the applied offer. */
  description?: string;
  /** What the customer types (upper case). An automatic-only offer may have no code. */
  code?: string;
  /** Applies without a code to every customer and order that qualifies. */
  automatic: boolean;
  status: OfferStatus;
  benefit: OfferBenefit;
  eligibleLineCodes: OfferLineCode[];
  /** Empty = every order type. */
  orderTypes: OfferOrderType[];
  /** Customer countries (ISO codes); empty = everywhere. */
  destinations: string[];
  /** Minimum order total before the discount. */
  minOrderInr?: number;
  /** ISO timestamps; open-ended when missing. */
  startsAt?: string;
  endsAt?: string;
  /** Total uses across all customers (reserved + redeemed). */
  totalLimit?: number;
  perCustomerLimit: number;
  /** Only for a customer's first paid order. */
  firstOrderOnly: boolean;
  /** Stops once the discount given (reserved + redeemed) would pass this amount. */
  budgetInr?: number;
  /** Influencer or partner the code belongs to, for reports. */
  owner?: string;
  /** Single-use personal codes can be generated for this offer (one per customer: win-back, apology, partner gifts). */
  personalCodes?: boolean;
  /**
   * When a paid order is fully refunded, its use is given back (counts, budget, and a personal code becomes usable
   * again). Missing = true. Turn off for single-use codes that must stay spent.
   */
  returnOnRefund?: boolean;
  usage: OfferUsage;
  createdBy: string;
  /**
   * Run by the platform, not edited in Admin → Offers. REFERRAL: the referred friend's first-order discount, which
   * applies automatically only to customers who signed up with a referral code (amount from the referral settings).
   * WELCOME: the welcome offer's personal codes, one per customer who has not ordered yet (Admin → Welcome offer).
   * NEW_YEAR: applies automatically to orders from a shopping request made during the offer (Admin → New Year offer).
   */
  system?: 'REFERRAL' | 'WELCOME' | 'NEW_YEAR';
}

/** The offer applied to an order: what it took off and whether that use is held, spent or given back. */
export interface OrderOffer {
  offerId: string;
  code?: string;
  name: string;
  /** Line label on the order, receipt and invoice, e.g. "Offer WELCOMEHOME". */
  label: string;
  automatic: boolean;
  /** Discount in INR paise (before tax: it lowers the taxable value of the charges it applies to). */
  discountInr: number;
  /** The same discount in the order's currency (minor units). */
  discountAmount: number;
  /** The charges the offer applies to (its discount is shared over them on the invoice). Absent on older orders. */
  eligibleLineCodes?: OfferLineCode[];
  /** GST no longer charged because the discount lowered the taxable value (INR paise); also off the amount payable. */
  taxReliefInr?: number;
  /** Applied with a single-use personal code (`code` is that code). */
  personalCode?: boolean;
  /**
   * RESERVED: held by an unpaid order. REDEEMED: spent on a paid order. RELEASED: given back because the order was
   * cancelled before payment (the order no longer carries the discount). RETURNED: the order was paid with the
   * discount and later fully refunded, so the use was given back (the discount still shows on its receipt and invoice).
   */
  status: 'RESERVED' | 'REDEEMED' | 'RELEASED' | 'RETURNED';
  /** When an unpaid order's hold on this offer ends (RESERVED only): the order is then cancelled and the use released. */
  holdUntil?: string;
}

/** A single-use personal code generated for an offer. */
export interface PersonalOfferCode {
  code: string;
  offerId: string;
  /** AVAILABLE: not used yet. RESERVED: on an unpaid order. REDEEMED: used on a paid order. */
  status: 'AVAILABLE' | 'RESERVED' | 'REDEEMED';
  /** Generation batch, so a batch can be exported again. */
  batchId: string;
  orderId?: string;
  userId?: string;
  usedAt?: string;
  /** Only this customer can use the code (welcome codes are sent to one customer). */
  assignedTo?: string;
  /** The code stops working after this time (ISO). */
  expiresAt?: string;
  createdAt: string;
  version: number;
}

/** Letters and digits that can't be mistaken for each other when typed from a message (no 0/O, 1/I/L). */
export const PERSONAL_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const PERSONAL_CODE_PREFIX_PATTERN = /^[A-Z0-9]{2,10}$/;
/** Random part of a personal code. With the prefix and hyphen a code stays within the 20-character limit. */
export const PERSONAL_CODE_RANDOM_LENGTH = 8;

/** "COMEBACK" + random digits → "COMEBACK-7KQ2M9XA". `random` returns integers in [0, alphabet length). */
export function personalCode(prefix: string, random: (n: number) => number): string {
  let tail = '';
  for (let i = 0; i < PERSONAL_CODE_RANDOM_LENGTH; i++) tail += PERSONAL_CODE_ALPHABET[random(PERSONAL_CODE_ALPHABET.length)];
  return `${prefix}-${tail}`;
}

export const OFFER_CODE_PATTERN = /^[A-Z0-9-]{4,20}$/;

/** "  welcomeHome " → "WELCOMEHOME". */
export const normalizeOfferCode = (code: string) => code.trim().toUpperCase().replace(/\s+/g, '');

export type OfferRejection =
  | 'NOT_FOUND'
  | 'NOT_ACTIVE'
  | 'NOT_STARTED'
  | 'ENDED'
  | 'ORDER_TYPE'
  | 'DESTINATION'
  | 'FIRST_ORDER'
  | 'MIN_ORDER'
  | 'NOT_ELIGIBLE'
  | 'CUSTOMER_LIMIT'
  | 'TOTAL_LIMIT'
  | 'BUDGET'
  /** A single-use personal code that has already been used (or is held by an unpaid order). */
  | 'CODE_USED'
  /** A referral code the customer can't use: their own, already referred, or not a new customer. */
  | 'REFERRAL_NOT_ALLOWED'
  /** A personal code sent to another customer. */
  | 'NOT_YOURS'
  /** A personal code past its own expiry date. */
  | 'CODE_EXPIRED';

export interface OfferCheckContext {
  lines: Pick<QuotationLine, 'code' | 'amount'>[];
  orderType: TransactionType;
  /** Customer's country (ISO code). */
  destination?: string;
  now: Date;
  /** The customer has no paid order yet. */
  isFirstOrder: boolean;
  /** This customer's uses of this offer (reserved + redeemed). */
  customerUses: number;
}

export type OfferEvaluation =
  | { ok: true; discountInr: number; eligibleInr: number }
  | { ok: false; reason: OfferRejection };

/** The order total: every line, including taxes and staff discounts. */
export const orderTotalInr = (lines: OfferCheckContext['lines']) => lines.reduce((s, l) => s + l.amount, 0);

/**
 * The charges an offer applies to. A staff discount already on the quotation is applied first: it is shared across
 * all charges in proportion, so the offer only works on what is left of its charges.
 */
export function eligibleChargesInr(lines: OfferCheckContext['lines'], codes: readonly OfferLineCode[]): number {
  const charges = lines.filter((l) => l.amount > 0 && l.code !== 'TAX' && l.code !== 'DISCOUNT');
  const all = charges.reduce((s, l) => s + l.amount, 0);
  const eligible = charges.filter((l) => (codes as readonly string[]).includes(l.code)).reduce((s, l) => s + l.amount, 0);
  const staffDiscount = -lines.filter((l) => l.code === 'DISCOUNT').reduce((s, l) => s + Math.min(0, l.amount), 0);
  if (!eligible || !all) return 0;
  return Math.max(0, eligible - Math.round((staffDiscount * eligible) / all));
}

/** Whether an offer applies to this customer and order, and the discount it gives. */
export function evaluateOffer(offer: Offer, ctx: OfferCheckContext): OfferEvaluation {
  const fail = (reason: OfferRejection): OfferEvaluation => ({ ok: false, reason });
  const now = ctx.now.toISOString();
  if (offer.status !== 'ACTIVE') return fail('NOT_ACTIVE');
  if (offer.startsAt && now < offer.startsAt) return fail('NOT_STARTED');
  if (offer.endsAt && now > offer.endsAt) return fail('ENDED');
  if (offer.orderTypes.length && !(offer.orderTypes as readonly string[]).includes(ctx.orderType)) return fail('ORDER_TYPE');
  if (offer.destinations.length && !(ctx.destination && offer.destinations.includes(ctx.destination.toUpperCase()))) return fail('DESTINATION');
  if (offer.firstOrderOnly && !ctx.isFirstOrder) return fail('FIRST_ORDER');
  const total = orderTotalInr(ctx.lines);
  if (offer.minOrderInr && total < offer.minOrderInr) return fail('MIN_ORDER');
  const eligibleInr = eligibleChargesInr(ctx.lines, offer.eligibleLineCodes);
  if (eligibleInr <= 0 || total <= 0) return fail('NOT_ELIGIBLE');
  if (ctx.customerUses >= offer.perCustomerLimit) return fail('CUSTOMER_LIMIT');
  const used = offer.usage.reserved + offer.usage.redeemed;
  if (offer.totalLimit !== undefined && used >= offer.totalLimit) return fail('TOTAL_LIMIT');

  let discountInr =
    offer.benefit.type === 'PERCENT'
      ? Math.round((eligibleInr * offer.benefit.percent) / 100)
      : offer.benefit.amountInr;
  if (offer.benefit.type === 'PERCENT' && offer.benefit.maxDiscountInr !== undefined) discountInr = Math.min(discountInr, offer.benefit.maxDiscountInr);
  discountInr = Math.max(0, Math.min(discountInr, eligibleInr, total));
  if (!discountInr) return fail('NOT_ELIGIBLE');

  if (offer.budgetInr !== undefined) {
    const spent = offer.usage.reservedDiscountInr + offer.usage.redeemedDiscountInr;
    if (spent + discountInr > offer.budgetInr) return fail('BUDGET');
  }
  return { ok: true, discountInr, eligibleInr };
}

export interface OfferCandidate {
  offer: Offer;
  evaluation: OfferEvaluation;
}

/**
 * One offer per order. When the customer's code and an automatic offer both apply, the customer gets the larger
 * discount; on a tie the code wins, because the customer chose it.
 */
export function chooseOffer(code: OfferCandidate | undefined, automatic: readonly OfferCandidate[]): OfferCandidate | undefined {
  const valid = [...(code?.evaluation.ok ? [code] : []), ...automatic.filter((a) => a.evaluation.ok)];
  let best: OfferCandidate | undefined;
  for (const c of valid) {
    const d = (c.evaluation as { discountInr: number }).discountInr;
    if (!best || d > (best.evaluation as { discountInr: number }).discountInr) best = c;
  }
  return best;
}

/** What the customer is told when a code does not apply. */
export function offerRejectionMessage(reason: OfferRejection, offer?: Pick<Offer, 'minOrderInr' | 'endsAt'>): string {
  switch (reason) {
    case 'NOT_FOUND':
      return 'This code is not valid. Check the spelling and try again.';
    case 'NOT_ACTIVE':
      return 'This code is not available at the moment.';
    case 'NOT_STARTED':
      return 'This offer has not started yet.';
    case 'ENDED':
      return 'This offer has ended.';
    case 'ORDER_TYPE':
      return 'This code cannot be used for this kind of order.';
    case 'DESTINATION':
      return 'This code is not available in your country.';
    case 'FIRST_ORDER':
      return 'This code is for your first order only.';
    case 'MIN_ORDER':
      return offer?.minOrderInr
        ? `This code needs an order of at least ₹${(offer.minOrderInr / 100).toLocaleString('en-IN')}.`
        : 'This order is below the minimum for this code.';
    case 'NOT_ELIGIBLE':
      return 'This code does not apply to any of the charges in this order.';
    case 'CUSTOMER_LIMIT':
      return 'You have already used this code.';
    case 'TOTAL_LIMIT':
    case 'BUDGET':
      return 'This offer has been fully used.';
    case 'CODE_USED':
      return 'This code has already been used. Each personal code works once.';
    case 'NOT_YOURS':
      return 'This code was sent to another customer and works only on their account.';
    case 'CODE_EXPIRED':
      return 'This code has expired.';
    case 'REFERRAL_NOT_ALLOWED':
      return 'Referral codes are for new customers, and can’t be your own or used after you were already referred.';
  }
}

/** "10% off fees (up to ₹500)" / "₹500 off" — for admin lists and the customer's applied-offer note. */
export function describeOfferBenefit(b: OfferBenefit): string {
  const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN')}`;
  if (b.type === 'FIXED') return `${rupees(b.amountInr)} off`;
  return `${b.percent}% off${b.maxDiscountInr !== undefined ? ` (up to ${rupees(b.maxDiscountInr)})` : ''}`;
}

/** Whether the code a customer entered applies. */
export type OfferCodeStatus =
  | { code: string; ok: true; /** A different offer gave a bigger discount and was applied instead. */ betterOfferApplied: boolean }
  | { code: string; ok: false; reason: OfferRejection; message: string };

/** What the customer will pay, with the offer that applies, before they confirm (POST /me/checkout/preview). */
export interface OfferPreview {
  totalInr: number;
  discountInr: number;
  /** GST taken off with the discount (quotations that charge GST line by line), already out of `payableInr`. */
  taxReliefInr?: number;
  payableInr: number;
  applied?: { offerId: string; code?: string; name: string; description?: string; label: string; automatic: boolean; discountInr: number };
  /** Present when the customer entered a code. */
  codeStatus?: OfferCodeStatus;
  /** RootsLocker Credit the customer can use on top of the offer (absent while credit is switched off). */
  credit?: { enabled: boolean; availableInr: number; usableInr: number; minRedeemInr: number; maxRedeemPct: number };
}

/**
 * When an unpaid order's hold on its offer or RootsLocker Credit ends (undefined when it holds neither). Orders placed before holds were
 * recorded count from when they were placed.
 */
export function offerHoldEndsAt(order: Pick<Order, 'offer' | 'credit' | 'createdAt'>, holdHours: number): string | undefined {
  const offerHeld = order.offer?.status === 'RESERVED';
  const creditHeld = order.credit?.status === 'RESERVED';
  if (!offerHeld && !creditHeld) return undefined;
  return (offerHeld ? order.offer!.holdUntil : undefined) ?? (creditHeld ? order.credit!.holdUntil : undefined) ?? new Date(new Date(order.createdAt).getTime() + holdHours * 3_600_000).toISOString();
}
