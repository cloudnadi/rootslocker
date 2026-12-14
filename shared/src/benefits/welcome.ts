import type { BaseEntity } from '../types';
import { DEFAULT_OFFER_LINE_CODES, type OfferBenefit, type OfferLineCode } from './offers';

/**
 * Welcome offer (Customer Benefits). Customers who signed up but have not placed a shopping request, shipping request,
 * gift order or Shop order yet get a single-use personal code for their first order, sent in a short series of
 * reminders (by default 2, 7 and 14 days after sign-up). The code belongs to that customer only and expires after
 * `validDays`. The discount is a normal offer, so it shows on the order, receipt and GST invoice like any other.
 */

/** The platform-run offer the welcome codes belong to. */
export const WELCOME_OFFER_ID = 'welcome-first-order';
/** Prefix of every welcome code: WELCOME-7KQ2M9XA. */
export const WELCOME_CODE_PREFIX = 'WELCOME';

/** Who gets the series. ALL: every customer with e-mail notifications on. MARKETING_OPT_IN: only those who ticked "offers and news". */
export const WELCOME_AUDIENCES = ['ALL', 'MARKETING_OPT_IN'] as const;
export type WelcomeAudience = (typeof WELCOME_AUDIENCES)[number];

export interface WelcomeOfferSettings {
  /** Reminders are sent. Codes already sent keep working when this is switched off. */
  enabled: boolean;
  benefit: OfferBenefit;
  eligibleLineCodes: OfferLineCode[];
  /** A code works for this many days from when it is first sent. */
  validDays: number;
  /** Days after sign-up each reminder goes out, ascending (at most 5). The first one carries the code. */
  nudgeDays: number[];
  audience: WelcomeAudience;
}

export const DEFAULT_WELCOME_OFFER_SETTINGS: WelcomeOfferSettings = {
  enabled: false,
  benefit: { type: 'PERCENT', percent: 25, maxDiscountInr: 50_000 },
  eligibleLineCodes: DEFAULT_OFFER_LINE_CODES,
  validDays: 30,
  nudgeDays: [2, 7, 14],
  audience: 'ALL',
};

export function welcomeOfferSettings(config: { welcomeOffer?: Partial<WelcomeOfferSettings> }): WelcomeOfferSettings {
  const s = { ...DEFAULT_WELCOME_OFFER_SETTINGS, ...config.welcomeOffer };
  return { ...s, nudgeDays: [...new Set(s.nudgeDays)].sort((a, b) => a - b) };
}

/**
 * ACTIVE: reminders still to come. STARTED: the customer placed a request or order (or used the code). OPTED_OUT: they
 * asked for no more. COMPLETED: every reminder was sent. EXPIRED: the code ran out first.
 */
export const WELCOME_CAMPAIGN_STATUSES = ['ACTIVE', 'STARTED', 'OPTED_OUT', 'COMPLETED', 'EXPIRED'] as const;
export type WelcomeCampaignStatus = (typeof WELCOME_CAMPAIGN_STATUSES)[number];

/** One customer's welcome series. Its id is the customer's id (a customer gets one series, ever). */
export interface WelcomeCampaign extends BaseEntity {
  userId: string;
  status: WelcomeCampaignStatus;
  /** SIGNUP: picked up by the daily job after sign-up. EXISTING: an earlier customer, started by staff. */
  source: 'SIGNUP' | 'EXISTING';
  /** Day 0 of the series: the sign-up time, or for an existing customer a time set so the first reminder is due at once. */
  anchorAt: string;
  /** The customer's personal code (set with the first reminder). */
  code?: string;
  expiresAt?: string;
  /** Reminders sent (index into the settings' nudgeDays), with the channels each went by. Skipped ones have no channels. */
  sent: { step: number; at: string; channels: string[]; skipped?: boolean }[];
  stoppedAt?: string;
}

const DAY = 86_400_000;

/**
 * The reminder to send now, if any: the latest one that is due and not sent yet. Earlier ones that were missed (the
 * customer was picked up late) are skipped, so a customer never gets two at once.
 */
export function dueWelcomeStep(c: Pick<WelcomeCampaign, 'anchorAt' | 'sent'>, nudgeDays: readonly number[], now: Date): number | undefined {
  const done = new Set(c.sent.map((s) => s.step));
  const elapsed = now.getTime() - new Date(c.anchorAt).getTime();
  let due: number | undefined;
  nudgeDays.forEach((d, i) => {
    if (elapsed >= d * DAY && !done.has(i)) due = i;
  });
  // Never go back to an earlier step than one already sent.
  const last = Math.max(-1, ...c.sent.map((s) => s.step));
  return due !== undefined && due > last ? due : undefined;
}

/** Which message a reminder is: the first one introduces the code, the last one says it is the last reminder. */
export function welcomeStage(step: number, sentBefore: number, steps: number): 'FIRST' | 'REMINDER' | 'LAST' {
  if (sentBefore === 0) return 'FIRST';
  return step >= steps - 1 ? 'LAST' : 'REMINDER';
}
