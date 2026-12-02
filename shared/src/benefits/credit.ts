import type { BaseEntity } from '../types';
import { DEFAULT_OFFER_LINE_CODES, eligibleChargesInr, type OfferCheckContext, type OfferLineCode } from './offers';

/**
 * RootsLocker Credit (Customer Benefits, Phase 2): the rewards wallet, shown to customers in rupees.
 *
 * 1 credit = ₹1. Amounts are stored in paise like every other amount, always in whole rupees. Credit is earned only:
 * it can't be bought, topped up, withdrawn or transferred (the RBI position; the accountant to confirm).
 *
 * Credit is held in LOTS: one per grant (an order's earning, a referral reward, a staff adjustment), each with its
 * category, where it came from and when it expires. Spending takes from the lots that expire soonest. Every movement
 * is also an immutable LEDGER entry; the per-customer ACCOUNT holds cached totals that a nightly job checks.
 */

export const CREDIT_CATEGORIES = ['LOYALTY', 'PROMOTIONAL', 'REFERRAL', 'SERVICE_RECOVERY'] as const;
export type CreditCategory = (typeof CREDIT_CATEGORIES)[number];

export const CREDIT_CATEGORY_LABELS: Record<CreditCategory, string> = {
  LOYALTY: 'Earned on orders',
  PROMOTIONAL: 'Promotional',
  REFERRAL: 'Referral reward',
  SERVICE_RECOVERY: 'From our team',
};

export interface RewardsSettings {
  /** Credit is earned and can be spent. Off until the accountant and RBI sign-off; existing credit is kept. */
  enabled: boolean;
  /** Rupees of eligible charges per credit earned: 20 → 5% back. */
  inrPerCredit: number;
  /** Which quotation lines earn credit and can be paid with it. RootsLocker's own fees by default. */
  eligibleLineCodes: OfferLineCode[];
  /** Least available credit before any can be used (paise). */
  minRedeemInr: number;
  /** Most of an order's eligible charges (after any offer) that credit can pay (percent). */
  maxRedeemPct: number;
  /** Earned, referral and staff credit expires this many days after it becomes available. */
  expiryDays: number;
  /** Customers are reminded this many days before credit expires. */
  expiryReminderDays: number;
  /** Largest manual adjustment without the finance permission (paise). */
  adjustLimitInr: number;
  /** Alert e-mail when credit issued in a calendar month passes this (paise; 0 = never). */
  monthlyIssueAlertInr: number;
}

export const DEFAULT_REWARDS_SETTINGS: RewardsSettings = {
  enabled: false,
  inrPerCredit: 20,
  eligibleLineCodes: DEFAULT_OFFER_LINE_CODES,
  minRedeemInr: 10_000,
  maxRedeemPct: 20,
  expiryDays: 365,
  expiryReminderDays: 30,
  adjustLimitInr: 200_000,
  monthlyIssueAlertInr: 0,
};

export type CreditLotStatus = 'PENDING' | 'AVAILABLE' | 'EXPIRED' | 'REVERSED';

/** One grant of credit. `remainingInr` is what is left to spend (reserved and spent amounts are taken out of it). */
export interface CreditLot {
  lotId: string;
  userId: string;
  category: CreditCategory;
  amountInr: number;
  remainingInr: number;
  status: CreditLotStatus;
  /** The order it was earned on, or the order a referral reward came from. */
  orderId?: string;
  referralId?: string;
  /** Shown to the customer (e.g. "Order ORD-1042", "Sorry about the delay"). */
  description: string;
  /** Staff member who issued it (manual adjustments). */
  issuedBy?: string;
  createdAt: string;
  availableAt?: string;
  expiresAt?: string;
  /** When the customer was reminded that it expires soon. */
  remindedAt?: string;
  version: number;
}

export const LEDGER_TYPES = ['EARNED_PENDING', 'EARNED', 'RESERVED', 'RELEASED', 'REDEEMED', 'RETURNED', 'EXPIRED', 'REVERSED', 'MANUAL_ADJUSTMENT'] as const;
export type LedgerType = (typeof LEDGER_TYPES)[number];

/** An immutable record of one movement. `amountInr` is positive; the type says which way it moved. */
export interface RewardLedgerEntry {
  id: string;
  userId: string;
  type: LedgerType;
  amountInr: number;
  category?: CreditCategory;
  lotId?: string;
  orderId?: string;
  /** Order number or reason, for the customer's history. */
  description: string;
  actorId: string;
  createdAt: string;
}

/** Cached totals (paise), kept in step with the lots in the same writes. */
export interface RewardAccount extends Omit<BaseEntity, 'id'> {
  userId: string;
  availableInr: number;
  pendingInr: number;
  reservedInr: number;
  lifetimeEarnedInr: number;
}

/** Credit used on an order. `amount` is the same in the order's currency (minor units). */
export interface OrderCredit {
  amountInr: number;
  amount: number;
  /** RESERVED: unpaid order. REDEEMED: paid. RELEASED: order cancelled unpaid. RETURNED: paid, then refunded (all of it). */
  status: 'RESERVED' | 'REDEEMED' | 'RELEASED' | 'RETURNED';
  /** Which lots it came from, so it goes back to the same lots. */
  allocations: { lotId: string; amountInr: number }[];
  /** Given back so far by partial refunds. */
  returnedInr?: number;
  /** When an unpaid order's hold on this credit ends (RESERVED only), like an offer's. */
  holdUntil?: string;
}

/** Credit earned on an order: pending until the order completes, then available. */
export interface OrderEarning {
  lotId: string;
  amountInr: number;
  status: 'PENDING' | 'AVAILABLE' | 'REVERSED';
  /** Taken back so far by refunds. */
  reversedInr?: number;
}

/** The rewards settings in effect (settings saved before a field existed get its default). */
export function rewardsSettings(config: { rewards?: Partial<RewardsSettings> }): RewardsSettings {
  return { ...DEFAULT_REWARDS_SETTINGS, ...config.rewards };
}

/** Whole rupees, rounded down (paise). */
export const creditRupees = (paise: number) => Math.max(0, Math.floor(paise / 100) * 100);

/** Eligible charges of an order, net of the staff discount and an offer's discount (paise). */
export function creditEligibleInr(lines: OfferCheckContext['lines'], settings: Pick<RewardsSettings, 'eligibleLineCodes'>, offerDiscountInr = 0): number {
  return Math.max(0, eligibleChargesInr(lines, settings.eligibleLineCodes) - offerDiscountInr);
}

/** Credit earned on `paidEligibleInr` of eligible charges actually paid (not with credit): 1 credit per ₹inrPerCredit. */
export function creditEarned(paidEligibleInr: number, settings: Pick<RewardsSettings, 'inrPerCredit'>): number {
  if (settings.inrPerCredit <= 0) return 0;
  return Math.floor(paidEligibleInr / (settings.inrPerCredit * 100)) * 100;
}

/** The most credit usable on an order: nothing below the minimum balance, else up to the % of its eligible charges. */
export function creditUsable(availableInr: number, eligibleAfterOfferInr: number, settings: Pick<RewardsSettings, 'minRedeemInr' | 'maxRedeemPct'>): number {
  if (availableInr < settings.minRedeemInr || availableInr <= 0) return 0;
  return creditRupees(Math.min(availableInr, (eligibleAfterOfferInr * settings.maxRedeemPct) / 100));
}

/** Takes `amountInr` from the lots that expire soonest (lots without an expiry last). Throws if they hold too little. */
export function allocateCredit(lots: Pick<CreditLot, 'lotId' | 'remainingInr' | 'status' | 'expiresAt' | 'createdAt'>[], amountInr: number): { lotId: string; amountInr: number }[] {
  const usable = lots
    .filter((l) => l.status === 'AVAILABLE' && l.remainingInr > 0)
    .sort((a, b) => (a.expiresAt ?? '9999').localeCompare(b.expiresAt ?? '9999') || a.createdAt.localeCompare(b.createdAt));
  const out: { lotId: string; amountInr: number }[] = [];
  let left = amountInr;
  for (const l of usable) {
    if (left <= 0) break;
    const take = Math.min(l.remainingInr, left);
    out.push({ lotId: l.lotId, amountInr: take });
    left -= take;
  }
  if (left > 0) throw new Error('Not enough credit');
  return out;
}

/** Splits `amountInr` across allocations in proportion, in whole rupees, never more than each allocation. */
export function proportionOf(allocations: { lotId: string; amountInr: number }[], amountInr: number) {
  const total = allocations.reduce((s, a) => s + a.amountInr, 0);
  if (!total || amountInr <= 0) return [];
  let left = Math.min(amountInr, total);
  return allocations.map((a, i) => {
    const share = i === allocations.length - 1 ? left : Math.min(a.amountInr, creditRupees((amountInr * a.amountInr) / total));
    left -= share;
    return { lotId: a.lotId, amountInr: share };
  }).filter((a) => a.amountInr > 0);
}
