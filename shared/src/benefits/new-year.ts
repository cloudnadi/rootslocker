import type { BaseEntity } from '../types';

/**
 * New Year offer (Customer Benefits). Every shopping request created between `startsOn` and `endsOn` (days in India,
 * both included) gets the Personal Shopper fee and the shipping handling fee reduced. What counts is when the request
 * was created, not when it is paid or shipped, so the discounts still apply to orders placed after the offer ends.
 * Staff e-mail it once to customers who agreed to news and offers (Admin → New Year offer).
 */

/** The platform-run offers that carry the two discounts. */
export const NEW_YEAR_SHOPPING_OFFER_ID = 'new-year-shopping';
export const NEW_YEAR_HANDLING_OFFER_ID = 'new-year-handling';

export interface NewYearOfferSettings {
  /** The discounts apply and the e-mail can be sent. Switching it off stops the discount on orders not yet placed. */
  enabled: boolean;
  /** First and last day (YYYY-MM-DD, India) a shopping request can be created to get the offer. */
  startsOn: string;
  endsOn: string;
  /** % off the Personal Shopper fee (100 = free) on the request's own order. */
  serviceFeePercent: number;
  /** % off the handling fee on the shipping order that carries the request's items. */
  handlingPercent: number;
}

export const DEFAULT_NEW_YEAR_OFFER_SETTINGS: NewYearOfferSettings = {
  enabled: false,
  startsOn: '2026-12-25',
  endsOn: '2026-12-31',
  serviceFeePercent: 100,
  handlingPercent: 50,
};

export const newYearOfferSettings = (config: { newYearOffer?: Partial<NewYearOfferSettings> }): NewYearOfferSettings => ({
  ...DEFAULT_NEW_YEAR_OFFER_SETTINGS,
  ...config.newYearOffer,
});

/** The offer's first and last moment: 00:00 IST on the first day to 23:59:59.999 IST on the last. */
export function newYearWindow(s: Pick<NewYearOfferSettings, 'startsOn' | 'endsOn'>): { from: string; to: string } {
  return { from: new Date(`${s.startsOn}T00:00:00.000+05:30`).toISOString(), to: new Date(`${s.endsOn}T23:59:59.999+05:30`).toISOString() };
}

/** Whether something created at `createdAt` (ISO) falls within the offer. */
export function inNewYearWindow(s: Pick<NewYearOfferSettings, 'startsOn' | 'endsOn'>, createdAt: string): boolean {
  const { from, to } = newYearWindow(s);
  return createdAt >= from && createdAt <= to;
}

/** That a customer was sent the offer e-mail. One per customer and campaign, so nobody gets it twice. */
export interface NewYearSend extends BaseEntity {
  userId: string;
  /** The year the offer ends in ("2026"). */
  campaign: string;
  /** SENDING while the e-mail is being handed over; removed again if that fails. */
  status: 'SENDING' | 'SENT';
  sentAt?: string;
}
