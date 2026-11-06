/**
 * Supported currencies. Amounts are ALWAYS stored as integer minor units
 * (e.g. paise for INR, cents for USD, yen for JPY) to avoid floating point errors.
 */
export const CURRENCIES = ['INR', 'JPY', 'USD', 'GBP', 'EUR', 'AUD', 'CAD', 'SGD', 'AED'] as const;
export type CurrencyCode = (typeof CURRENCIES)[number];

/** Number of decimal places (ISO 4217 minor unit exponent). */
export const CURRENCY_DECIMALS: Record<CurrencyCode, number> = {
  INR: 2,
  JPY: 0,
  USD: 2,
  GBP: 2,
  EUR: 2,
  AUD: 2,
  CAD: 2,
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

/** The currency a visitor expects to see for each launch destination, when we know nothing else about them. */
export const DESTINATION_CURRENCY: Record<string, CurrencyCode> = { JP: 'JPY', US: 'USD', GB: 'GBP', CA: 'CAD', AU: 'AUD', AE: 'AED' };

/** Every currency the calculator can show beside INR (one per launch destination). Their rates are always kept up to date. */
export const DISPLAY_CURRENCIES: CurrencyCode[] = [...new Set(Object.values(DESTINATION_CURRENCY))];

/** The currencies a visitor can pick on public pages (INR is the billed currency; the rest are approximate). */
export const SWITCHER_CURRENCIES: CurrencyCode[] = ['INR', 'JPY', 'USD', 'GBP', 'EUR', 'AUD', 'CAD', 'AED'];

const EURO_REGIONS = new Set(['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE']);

/** The switcher currency that suits a browser locale ("en-GB" → GBP, "de-DE" → EUR); INR when unknown or not offered. */
export function currencyForLocale(locale?: string | null): CurrencyCode {
  const region = locale?.split(/[-_]/)[1]?.toUpperCase();
  if (!region) return BASE_CURRENCY;
  if (EURO_REGIONS.has(region)) return 'EUR';
  const code = region === 'IN' ? BASE_CURRENCY : DESTINATION_CURRENCY[region];
  return code && SWITCHER_CURRENCIES.includes(code) ? code : BASE_CURRENCY;
}

/**
 * The currency to show next to INR: the signed-in customer's preferred currency, else the one
 * inferred from the destination (JP→JPY, US→USD, GB→GBP, CA→CAD, AU→AUD, AE→AED, otherwise the
 * country's default). `undefined` when that is INR itself, because there is nothing to add.
 */
export function visitorCurrency(opts: { preferred?: string | null; destination?: string | null; fallbackFor?: (code: string) => CurrencyCode | undefined }): CurrencyCode | undefined {
  const pick = isCurrency(opts.preferred) ? opts.preferred : opts.destination ? DESTINATION_CURRENCY[opts.destination.toUpperCase()] ?? opts.fallbackFor?.(opts.destination) : undefined;
  return pick && pick !== BASE_CURRENCY ? pick : undefined;
}

/**
 * Approximate amount in another currency from INR minor units, using the configured exchange
 * rates (INR per 1 unit, the same table the quotations use). `undefined` when there is no rate.
 */
export function approxFromInr(inrMinor: number, currency: CurrencyCode, exchangeRates: Partial<Record<CurrencyCode, number>>): Money | undefined {
  const rate = exchangeRates[currency];
  if (!(typeof rate === 'number' && rate > 0)) return undefined;
  return { amount: convertFromInr(inrMinor, currency, rate), currency };
}
