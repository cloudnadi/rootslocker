/**
 * Supported currencies. Amounts are ALWAYS stored as integer minor units
 * (e.g. paise for INR, cents for USD, yen for JPY) to avoid floating point errors.
 */
export const CURRENCIES = ['INR', 'JPY', 'USD', 'GBP', 'EUR', 'AUD', 'SGD', 'AED'] as const;
export type CurrencyCode = (typeof CURRENCIES)[number];

/** Number of decimal places (ISO 4217 minor unit exponent). */
export const CURRENCY_DECIMALS: Record<CurrencyCode, number> = {
  INR: 2,
  JPY: 0,
  USD: 2,
  GBP: 2,
  EUR: 2,
  AUD: 2,
  SGD: 2,
  AED: 2,
};

export const BASE_CURRENCY: CurrencyCode = 'INR';

export interface Money {
  /** Integer amount in minor units of `currency`. */
  amount: number;
  currency: CurrencyCode;
}

export function isCurrency(value: unknown): value is CurrencyCode {
  return typeof value === 'string' && (CURRENCIES as readonly string[]).includes(value);
}

export function toMinor(major: number, currency: CurrencyCode): number {
  return Math.round(major * 10 ** CURRENCY_DECIMALS[currency]);
}

export function toMajor(minor: number, currency: CurrencyCode): number {
  return minor / 10 ** CURRENCY_DECIMALS[currency];
}

/**
 * Converts an INR minor-unit amount into another currency.
 * `inrPerUnit` is how many INR one unit (major) of the target currency costs.
 * Rounds half-up to the target currency's minor unit.
 */
export function convertFromInr(inrMinor: number, target: CurrencyCode, inrPerUnit: number): number {
  if (target === 'INR') return inrMinor;
  if (!(inrPerUnit > 0)) throw new Error(`Invalid exchange rate for ${target}`);
  const inrMajor = toMajor(inrMinor, 'INR');
  return toMinor(inrMajor / inrPerUnit, target);
}

/**
 * Formats money for display. INR uses Indian digit grouping (₹1,23,456.00); other currencies use
 * the viewer's own locale (browser) or international English, so each customer sees familiar formats.
 */
export function formatMoney(money: Money, locale?: string): string {
  return new Intl.NumberFormat(locale ?? (money.currency === 'INR' ? 'en-IN' : undefined), {
    style: 'currency',
    currency: money.currency,
    minimumFractionDigits: CURRENCY_DECIMALS[money.currency],
    maximumFractionDigits: CURRENCY_DECIMALS[money.currency],
  }).format(toMajor(money.amount, money.currency));
}
