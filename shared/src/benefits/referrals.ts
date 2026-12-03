import type { BaseEntity } from '../types';

/**
 * Referrals (Customer Benefits, Phase 2). Every customer has a personal code and link to share. A friend who signs up
 * with it gets a discount on their first qualifying order straight away; the referrer gets RootsLocker Credit once that
 * order is delivered. Referrals need RootsLocker Credit to be switched on (the referrer is paid in credit).
 */

export interface ReferralSettings {
  /** Referrals run (only while RootsLocker Credit is also switched on). */
  enabled: boolean;
  /** Off the referred friend's first qualifying order, applied automatically at checkout (paise). */
  refereeDiscountInr: number;
  /** RootsLocker Credit for the referrer when that order is delivered (paise). */
  referrerCreditInr: number;
  /** A qualifying order has at least this much in eligible charges (paise). */
  minQualifyingInr: number;
  /** Most rewarded referrals per referrer in 12 months; more go to the review queue. */
  maxPerYear: number;
  /** How long a referral link is remembered in the friend's browser (days). */
  linkDays: number;
}

export const DEFAULT_REFERRAL_SETTINGS: ReferralSettings = {
  enabled: false,
  refereeDiscountInr: 25_000,
  referrerCreditInr: 25_000,
  minQualifyingInr: 100_000,
  maxPerYear: 20,
  linkDays: 30,
};

export function referralSettings(config: { referrals?: Partial<ReferralSettings> }): ReferralSettings {
  return { ...DEFAULT_REFERRAL_SETTINGS, ...config.referrals };
}

/**
 * PENDING: signed up with the code, no qualifying paid order yet. QUALIFIED: the qualifying order is paid, waiting for
 * delivery. REVIEW: held for staff (yearly cap reached, same address as the referrer). REWARDED: the referrer got their
 * credit. REJECTED: refused by staff, or the qualifying order was refunded before the reward. REVERSED: the reward was
 * taken back because the order was refunded.
 */
export const REFERRAL_STATUSES = ['PENDING', 'QUALIFIED', 'REVIEW', 'REWARDED', 'REJECTED', 'REVERSED'] as const;
export type ReferralStatus = (typeof REFERRAL_STATUSES)[number];

export interface Referral extends BaseEntity {
  referrerId: string;
  /** The referred friend. A customer can be referred once (the referral's id is theirs). */
  referredId: string;
  code: string;
  status: ReferralStatus;
  /** The qualifying order. */
  orderId?: string;
  orderNumber?: string;
  /** Why it is in review, rejected or reversed. */
  reason?: string;
  reviewedBy?: string;
  rewardedAt?: string;
}

/** Codes are a name and three characters: PRIYA-7K2. */
export const REFERRAL_CODE_PATTERN = /^[A-Z]{2,8}-[A-Z2-9]{3}$/;

/** The name part of a customer's code: their first name in capitals, A–Z only (FRIEND when there is none). */
export function referralCodeName(fullName: string | undefined): string {
  const first = (fullName ?? '').normalize('NFKD').replace(/[^\p{L}\s]/gu, '').trim().split(/\s+/)[0] ?? '';
  const ascii = first.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 8);
  return ascii.length >= 2 ? ascii : 'FRIEND';
}

/** True when the e-mail addresses or phone numbers belong to the same person (case, spaces and dots ignored). */
export function sameContact(a: { email?: string; phone?: string }, b: { email?: string; phone?: string }): boolean {
  const email = (e?: string) => {
    if (!e) return '';
    const [local = '', domain = ''] = e.trim().toLowerCase().split('@');
    // Gmail ignores dots and anything after +: a+1@gmail.com is the same inbox as a@gmail.com.
    const l = domain === 'gmail.com' || domain === 'googlemail.com' ? local.replace(/\./g, '').split('+')[0] : local.split('+')[0];
    return `${l}@${domain}`;
  };
  const phone = (p?: string) => (p ?? '').replace(/\D/g, '').slice(-10);
  return (!!a.email && email(a.email) === email(b.email)) || (phone(a.phone).length >= 8 && phone(a.phone) === phone(b.phone));
}

/** True when two delivery addresses are the same place (first line and postcode, ignoring case and punctuation). */
export function sameAddress(a: { line1?: string; postalCode?: string }, b: { line1?: string; postalCode?: string }): boolean {
  const norm = (s?: string) => (s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return !!norm(a.line1) && norm(a.line1) === norm(b.line1) && norm(a.postalCode) === norm(b.postalCode);
}
