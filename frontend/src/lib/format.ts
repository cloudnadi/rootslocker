import { formatMoney, type CurrencyCode, type Money } from '@rootslocker/shared';

export const money = (m?: Money | null) => (m ? formatMoney(m) : '—');
export const inr = (paise?: number | null) => (paise === undefined || paise === null ? '—' : formatMoney({ amount: paise, currency: 'INR' }));
export const inCurrency = (amount: number, currency: CurrencyCode) => formatMoney({ amount, currency });

export function date(iso?: string | null, withTime = false) {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', ...(withTime ? { timeStyle: 'short' } : {}) }).format(new Date(iso));
}

export const weight = (grams?: number | null) => (grams ? `${(grams / 1000).toFixed(2)} kg` : '—');

export const dims = (d?: { lengthCm: number; widthCm: number; heightCm: number } | null) =>
  d ? `${d.lengthCm} × ${d.widthCm} × ${d.heightCm} cm` : '—';

export const shortId = (id: string) => id.slice(-8);
