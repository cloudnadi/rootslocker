import { formatMoney, type CurrencyCode, type Money } from '@rootslocker/shared';

export const money = (m?: Money | null) => (m ? formatMoney(m) : '—');
export const inr = (paise?: number | null) => (paise === undefined || paise === null ? '—' : formatMoney({ amount: paise, currency: 'INR' }));
export const inCurrency = (amount: number, currency: CurrencyCode) => formatMoney({ amount, currency });

/**
 * A date, or a date and time. Times always carry their time zone ("28 Oct 2026, 02:15 IST"), shown in
 * the viewer's own zone (the browser's), so nobody has to guess which clock it is.
 */
export function date(iso?: string | null, withTime = false) {
  if (!iso) return '—';
  if (!withTime) return new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium' }).format(new Date(iso));
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short' }).format(new Date(iso));
}

export const weight = (grams?: number | null) => (grams ? `${(grams / 1000).toFixed(2)} kg` : '—');

export const dims = (d?: { lengthCm: number; widthCm: number; heightCm: number } | null) =>
  d ? `${d.lengthCm} × ${d.widthCm} × ${d.heightCm} cm` : '—';

export const shortId = (id: string) => id.slice(-8);

/** Whole rupees, rounded (₹17,411): for ranges, where paise would suggest false precision. */
export const inrWhole = (paise?: number | null) =>
  paise === undefined || paise === null ? '—' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Math.round(paise / 100));

/** INR for marketing copy: whole rupees without decimals (₹299), paise only when present (₹299.50). */
export function inrShort(paise?: number | null) {
  if (paise === undefined || paise === null) return '—';
  if (paise % 100 !== 0) return inr(paise);
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(paise / 100);
}
