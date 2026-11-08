import type { Range } from '@rootslocker/shared';
import { t } from '@/i18n';
import { inrShort } from './format';

/** Grams as "150 g" or "1.2 kg". */
export function gramsText(g: number): string {
  const a = Math.abs(Math.round(g));
  return a >= 1000 ? `${Number((a / 1000).toFixed(2))} kg` : `${a} g`;
}

const signedGrams = (g: number) => `${g < 0 ? '−' : '+'}${gramsText(g)}`;
const signedInr = (paise: number) => `${paise < 0 ? '−' : '+'}${inrShort(Math.abs(paise))}`;

/** A range as "84–252 g" (same unit for both ends) or a single amount when the ends are equal. */
function span(lo: number, hi: number, fmt: (n: number) => string) {
  const a = Math.min(Math.abs(lo), Math.abs(hi));
  const b = Math.max(Math.abs(lo), Math.abs(hi));
  return a === b ? fmt(a) : `${fmt(a)} to ${fmt(b)}`;
}

/** How an option may change the weight, worded as an estimate. `weightKnown` is false when the items have no measured weight yet. */
export function weightEffectText(r: Range, opts: { perItem?: boolean; weightKnown?: boolean } = {}): string {
  if (opts.weightKnown === false) return t('shipments.repackOptions.weight.unknown');
  if (r.min === 0 && r.max === 0) return t('shipments.repackOptions.weight.none');
  if (r.max <= 0) return t('shipments.repackOptions.weight.lighter', { amount: span(r.min, r.max, gramsText) });
  if (r.min >= 0) return t(opts.perItem ? 'shipments.repackOptions.weight.heavierPerItem' : 'shipments.repackOptions.weight.heavier', { amount: span(r.min, r.max, gramsText) });
  return t('shipments.repackOptions.weight.mixed', { low: signedGrams(r.min), high: signedGrams(r.max) });
}

/** How an option may change the estimated shipping price; `undefined` means no carrier estimate exists for the route. */
export function shippingEffectText(r: Range | undefined): string {
  if (!r) return t('shipments.repackOptions.shipping.none');
  if (r.min === 0 && r.max === 0) return t('shipments.repackOptions.shipping.same');
  if (r.max <= 0) return t('shipments.repackOptions.shipping.lower', { amount: span(r.min, r.max, (n) => inrShort(n)) });
  if (r.min >= 0) return t('shipments.repackOptions.shipping.higher', { amount: span(r.min, r.max, (n) => inrShort(n)) });
  return t('shipments.repackOptions.shipping.mixed', { low: signedInr(r.min), high: signedInr(r.max) });
}

/** "about 1.95 kg" or "about 1.95 to 2.05 kg" for an estimated weight range. */
export function weightRangeText(r: Range): string {
  const lo = gramsText(r.min);
  const hi = gramsText(r.max);
  return r.min === r.max ? t('shipments.repackOptions.approx', { value: lo }) : t('shipments.repackOptions.approx', { value: `${lo} to ${hi}` });
}
