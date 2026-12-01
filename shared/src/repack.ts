import type { CarrierConfig, PlatformConfig } from './config';
import { estimateInternationalShipping } from './pricing';
import type { HandlingFeeRule } from './shipping-estimates';
import type { Dimensions } from './types';

/**
 * Repacking options a customer can add when they ask us to ship items from their locker:
 * remove the seller boxes, extra protection for fragile items, gift preparation.
 * Prices come from the pricing configuration; the effect on weight is an estimate (it depends on the actual boxes),
 * so everything shown to the customer is worded as "may".
 */
export const REPACK_OPTIONS = ['REMOVE_SELLER_BOXES', 'FRAGILE_PROTECTION', 'GIFT_PREPARATION'] as const;
export type RepackOption = (typeof REPACK_OPTIONS)[number];

export interface RepackSelection {
  removeSellerBoxes: boolean;
  /** The locker items that get extra protection (a fee applies per item). */
  fragileItemIds: string[];
  giftPreparation: boolean;
}

export const NO_REPACK: RepackSelection = { removeSellerBoxes: false, fragileItemIds: [], giftPreparation: false };

/** How much each option may change the weight (admin-editable; launch estimates). */
export interface RepackEffects {
  /** Removing seller boxes may lower the weight by between `minPct` and `maxPct` percent (both negative, minPct the larger saving). */
  removeBoxesWeightPct: { minPct: number; maxPct: number };
  /** Extra protection adds this much weight per protected item. */
  fragileWeightGramsPerItem: number;
  /** Gift preparation (wrapping, card) adds this much weight. */
  giftWeightGrams: number;
}

export const DEFAULT_REPACK_EFFECTS: RepackEffects = {
  removeBoxesWeightPct: { minPct: -12, maxPct: -4 },
  fragileWeightGramsPerItem: 150,
  giftWeightGrams: 100,
};

export type RepackPricingConfig = Pick<PlatformConfig, 'repackFeeInr' | 'fragileProtectionPerItemInr' | 'giftPackagingFromInr'>;

export interface RepackFeeLine {
  option: RepackOption;
  /** INR paise. */
  amountInr: number;
  /** Items the fee is per (fragile protection), otherwise 1. */
  quantity: number;
  /** True when the price is a starting price ("from") that the quotation may adjust (gift preparation). */
  from: boolean;
}

export interface Range {
  min: number;
  max: number;
}

const unique = (ids: string[]) => [...new Set(ids)];

/** The fees for a selection, from the pricing configuration. Fragile protection only counts items that are in the shipment. */
export function repackFeeLines(sel: RepackSelection, shipmentItemIds: string[], cfg: RepackPricingConfig): RepackFeeLine[] {
  const lines: RepackFeeLine[] = [];
  if (sel.removeSellerBoxes) lines.push({ option: 'REMOVE_SELLER_BOXES', amountInr: cfg.repackFeeInr, quantity: 1, from: false });
  const fragile = unique(sel.fragileItemIds).filter((id) => shipmentItemIds.includes(id));
  if (fragile.length) lines.push({ option: 'FRAGILE_PROTECTION', amountInr: cfg.fragileProtectionPerItemInr * fragile.length, quantity: fragile.length, from: false });
  if (sel.giftPreparation) lines.push({ option: 'GIFT_PREPARATION', amountInr: cfg.giftPackagingFromInr, quantity: 1, from: true });
  return lines;
}

export const repackFeeTotal = (lines: RepackFeeLine[]) => lines.reduce((s, l) => s + l.amountInr, 0);

/**
 * How a selection may change the estimated weight, as a range in grams (negative = lighter). Removing boxes is a percentage
 * of the shipment's weight; the other options add a fixed weight. Never lets the estimate go below zero.
 */
export function repackWeightDelta(sel: RepackSelection, items: { id: string; weightGrams?: number }[], fx: RepackEffects): Range {
  const total = items.reduce((s, i) => s + (i.weightGrams ?? 0), 0);
  let min = 0;
  let max = 0;
  if (sel.removeSellerBoxes && total > 0) {
    min += Math.round((total * fx.removeBoxesWeightPct.minPct) / 100);
    max += Math.round((total * fx.removeBoxesWeightPct.maxPct) / 100);
  }
  const fragile = unique(sel.fragileItemIds).filter((id) => items.some((i) => i.id === id)).length;
  const add = fragile * fx.fragileWeightGramsPerItem + (sel.giftPreparation ? fx.giftWeightGrams : 0);
  min += add;
  max += add;
  if (total + min < 0) min = -total;
  if (total + max < 0) max = -total;
  return { min: Math.min(min, max), max: Math.max(min, max) };
}

export const isRepackSelected = (sel: RepackSelection) => sel.removeSellerBoxes || sel.fragileItemIds.length > 0 || sel.giftPreparation;

export interface RepackOptionPreview {
  option: RepackOption;
  /** INR paise: per shipment, or per item for fragile protection. */
  feeInr: number;
  perItem: boolean;
  /** A starting price (gift preparation): the quotation may adjust it. */
  from: boolean;
  /** How this option alone may change the estimated weight: for the whole shipment, or for one item (fragile protection). */
  weightDeltaGrams: Range;
  /** How the cheapest estimated shipping price may change with that weight (undefined when there is no estimate). */
  shippingDeltaInr?: Range;
}

export interface RepackPreview {
  options: RepackOptionPreview[];
  /** Items already flagged as fragile in the locker: a sensible default for the fragile option. */
  fragileSuggestedItemIds: string[];
  selected: {
    lines: RepackFeeLine[];
    feeInr: number;
    weightDeltaGrams: Range;
    /** The shipment's weight with the selection: the measured weight plus the change. */
    estimatedWeightGrams: Range;
    shippingAmountInr?: Range;
    shippingDeltaInr?: Range;
  };
}

export interface PreviewItem {
  id: string;
  weightGrams?: number;
  fragile?: boolean;
}

/**
 * Cheapest estimated shipping price (INR paise) for a weight, or undefined when no carrier prices it. With a
 * handling rule it is the shipping charge the customer pays (carrier + handling fee), as in the calculator.
 */
function cheapest(grams: number, carriers: CarrierConfig[], country: string, dimensions?: Dimensions, handling?: HandlingFeeRule): number | undefined {
  const o = estimateInternationalShipping({ weightGrams: grams, dimensions, country }, carriers, handling)[0];
  return o ? (o.shippingChargeInr ?? o.amountInr) : undefined;
}

function shippingDelta(total: number, delta: Range, carriers: CarrierConfig[], country: string, dimensions?: Dimensions, handling?: HandlingFeeRule) {
  const base = cheapest(total, carriers, country, dimensions, handling);
  const lo = cheapest(total + delta.min, carriers, country, dimensions, handling);
  const hi = cheapest(total + delta.max, carriers, country, dimensions, handling);
  if (base === undefined || lo === undefined || hi === undefined) return undefined;
  return { min: Math.min(lo - base, hi - base), max: Math.max(lo - base, hi - base) };
}

/**
 * What the repacking options cost and how they may change weight and the estimated shipping price, for the
 * "ship selected" step: each option on its own (so the customer can compare before choosing) and the current selection together.
 */
export function buildRepackPreview(p: {
  items: PreviewItem[];
  selection: RepackSelection;
  config: RepackPricingConfig & { repackEffects: RepackEffects };
  carriers: CarrierConfig[];
  country: string;
  dimensions?: Dimensions;
  /** Platform shipping handling rule: when given, shipping amounts include the handling fee (what the customer pays). */
  handling?: HandlingFeeRule;
}): RepackPreview {
  const { items, selection, config, carriers, country, dimensions, handling } = p;
  const ids = items.map((i) => i.id);
  const total = items.reduce((s, i) => s + (i.weightGrams ?? 0), 0);
  const fx = config.repackEffects;
  const alone = (sel: RepackSelection) => {
    const w = repackWeightDelta(sel, items, fx);
    return { weightDeltaGrams: w, shippingDeltaInr: shippingDelta(total, w, carriers, country, dimensions, handling) };
  };
  const suggested = items.filter((i) => i.fragile).map((i) => i.id);
  const oneItem = suggested[0] ?? ids[0];
  const options: RepackOptionPreview[] = [
    { option: 'REMOVE_SELLER_BOXES', feeInr: config.repackFeeInr, perItem: false, from: false, ...alone({ ...NO_REPACK, removeSellerBoxes: true }) },
    { option: 'FRAGILE_PROTECTION', feeInr: config.fragileProtectionPerItemInr, perItem: true, from: false, ...alone({ ...NO_REPACK, fragileItemIds: oneItem ? [oneItem] : [] }) },
    { option: 'GIFT_PREPARATION', feeInr: config.giftPackagingFromInr, perItem: false, from: true, ...alone({ ...NO_REPACK, giftPreparation: true }) },
  ];
  const lines = repackFeeLines(selection, ids, config);
  const delta = repackWeightDelta(selection, items, fx);
  const chosen = isRepackSelected(selection);
  const base = cheapest(total, carriers, country, dimensions, handling);
  const lo = cheapest(total + delta.min, carriers, country, dimensions, handling);
  const hi = cheapest(total + delta.max, carriers, country, dimensions, handling);
  return {
    options,
    fragileSuggestedItemIds: suggested,
    selected: {
      lines,
      feeInr: repackFeeTotal(lines),
      weightDeltaGrams: delta,
      estimatedWeightGrams: { min: Math.max(0, total + delta.min), max: Math.max(0, total + delta.max) },
      ...(chosen && base !== undefined && lo !== undefined && hi !== undefined ? { shippingAmountInr: { min: Math.min(lo, hi), max: Math.max(lo, hi) }, shippingDeltaInr: { min: Math.min(lo, hi) - base, max: Math.max(lo, hi) - base } } : {}),
    },
  };
}
