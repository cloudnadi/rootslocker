import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, type CarrierConfig } from '../config';
import { calculateQuotation } from '../pricing';
import { DEFAULT_REPACK_EFFECTS, NO_REPACK, buildRepackPreview, isRepackSelected, repackFeeLines, repackFeeTotal, repackWeightDelta, type PreviewItem, type RepackSelection } from '../repack';

const cfg = { repackFeeInr: 25_000, fragileProtectionPerItemInr: 14_900, giftPackagingFromInr: 19_900, repackEffects: DEFAULT_REPACK_EFFECTS };
const items: PreviewItem[] = [
  { id: 'a', weightGrams: 1000, fragile: true },
  { id: 'b', weightGrams: 800 },
  { id: 'c', weightGrams: 200, fragile: true },
];
const ids = items.map((i) => i.id);
const sel = (o: Partial<RepackSelection>): RepackSelection => ({ ...NO_REPACK, ...o });

/** A carrier priced per started 0.5 kg: ₹1,000 + ₹800 per kg for Japan, so weight changes show in the price. */
const carrier: CarrierConfig = { code: 'DHL', name: 'DHL', enabled: true, serviceLevels: [{ code: 'EXPRESS', name: 'Express' }], volumetricDivisor: 5000, rateCard: [{ zone: 'JP', countries: ['JP'], baseInr: 100_000, perKgInr: 80_000, estimatedDays: { min: 3, max: 6 } }] };

describe('repack fees come from the pricing configuration', () => {
  it('charges nothing when nothing is chosen', () => {
    expect(repackFeeLines(NO_REPACK, ids, cfg)).toEqual([]);
    expect(isRepackSelected(NO_REPACK)).toBe(false);
  });
  it('removing seller boxes is the configured fee once per shipment', () => {
    expect(repackFeeLines(sel({ removeSellerBoxes: true }), ids, cfg)).toEqual([{ option: 'REMOVE_SELLER_BOXES', amountInr: 25_000, quantity: 1, from: false }]);
  });
  it('extra protection is the configured fee per protected item, counting only items in the shipment, once each', () => {
    const lines = repackFeeLines(sel({ fragileItemIds: ['a', 'c', 'a', 'zzz'] }), ids, cfg);
    expect(lines).toEqual([{ option: 'FRAGILE_PROTECTION', amountInr: 29_800, quantity: 2, from: false }]);
  });
  it('gift preparation is the configured starting price (₹199 by default) and marked as "from"', () => {
    expect(DEFAULT_CONFIG.giftPackagingFromInr).toBe(19_900);
    expect(repackFeeLines(sel({ giftPreparation: true }), ids, cfg)).toEqual([{ option: 'GIFT_PREPARATION', amountInr: 19_900, quantity: 1, from: true }]);
  });
  it('adds up several options, and follows a change in the configuration', () => {
    const all = sel({ removeSellerBoxes: true, fragileItemIds: ['a'], giftPreparation: true });
    expect(repackFeeTotal(repackFeeLines(all, ids, cfg))).toBe(25_000 + 14_900 + 19_900);
    expect(repackFeeTotal(repackFeeLines(all, ids, { ...cfg, repackFeeInr: 30_000, fragileProtectionPerItemInr: 10_000, giftPackagingFromInr: 0 }))).toBe(40_000);
  });
});

describe('weight estimate', () => {
  it('removing boxes lowers the weight by the configured percentage range of the whole shipment', () => {
    // 2,000 g in total: -12% to -4% = -240 g to -80 g
    expect(repackWeightDelta(sel({ removeSellerBoxes: true }), items, DEFAULT_REPACK_EFFECTS)).toEqual({ min: -240, max: -80 });
  });
  it('extra protection and gift preparation add weight', () => {
    expect(repackWeightDelta(sel({ fragileItemIds: ['a', 'c'] }), items, DEFAULT_REPACK_EFFECTS)).toEqual({ min: 300, max: 300 });
    expect(repackWeightDelta(sel({ giftPreparation: true }), items, DEFAULT_REPACK_EFFECTS)).toEqual({ min: 100, max: 100 });
  });
  it('combines options: boxes off and protection on gives a range around the net change', () => {
    expect(repackWeightDelta(sel({ removeSellerBoxes: true, fragileItemIds: ['a'], giftPreparation: true }), items, DEFAULT_REPACK_EFFECTS)).toEqual({ min: -240 + 250, max: -80 + 250 });
  });
  it('is zero for no choice, ignores items that are not in the shipment, and never goes below zero', () => {
    expect(repackWeightDelta(NO_REPACK, items, DEFAULT_REPACK_EFFECTS)).toEqual({ min: 0, max: 0 });
    expect(repackWeightDelta(sel({ fragileItemIds: ['nope'] }), items, DEFAULT_REPACK_EFFECTS)).toEqual({ min: 0, max: 0 });
    const tiny = [{ id: 'x', weightGrams: 100 }];
    const heavy = { ...DEFAULT_REPACK_EFFECTS, removeBoxesWeightPct: { minPct: -60, maxPct: -60 } };
    expect(repackWeightDelta(sel({ removeSellerBoxes: true }), tiny, heavy)).toEqual({ min: -60, max: -60 });
  });
  it('has no percentage effect when the items have no weight yet', () => {
    expect(repackWeightDelta(sel({ removeSellerBoxes: true }), [{ id: 'x' }], DEFAULT_REPACK_EFFECTS)).toEqual({ min: 0, max: 0 });
  });
  it('uses the configured effects', () => {
    const fx = { removeBoxesWeightPct: { minPct: -20, maxPct: -10 }, fragileWeightGramsPerItem: 50, giftWeightGrams: 30 };
    expect(repackWeightDelta(sel({ removeSellerBoxes: true, fragileItemIds: ['a'], giftPreparation: true }), items, fx)).toEqual({ min: -400 + 80, max: -200 + 80 });
  });
});

describe('preview for the ship-selected step', () => {
  const base = { items, config: cfg, carriers: [carrier], country: 'JP' };

  it('shows every option alone, with its price, weight change and shipping change', () => {
    const p = buildRepackPreview({ ...base, selection: NO_REPACK });
    expect(p.options.map((o) => o.option)).toEqual(['REMOVE_SELLER_BOXES', 'FRAGILE_PROTECTION', 'GIFT_PREPARATION']);
    const [boxes, fragile, gift] = p.options;
    expect(boxes).toMatchObject({ feeInr: 25_000, perItem: false, from: false, weightDeltaGrams: { min: -240, max: -80 } });
    expect(fragile).toMatchObject({ feeInr: 14_900, perItem: true, weightDeltaGrams: { min: 150, max: 150 } });
    expect(gift).toMatchObject({ feeInr: 19_900, perItem: false, from: true, weightDeltaGrams: { min: 100, max: 100 } });
    // 2.0 kg → ₹2,600; the carrier rounds up to the next 0.5 kg
    expect(boxes!.shippingDeltaInr!.min).toBeLessThanOrEqual(boxes!.shippingDeltaInr!.max);
    expect(boxes!.shippingDeltaInr!.max).toBeLessThanOrEqual(0); // lighter never costs more
    expect(fragile!.shippingDeltaInr!.min).toBeGreaterThanOrEqual(0); // heavier never costs less
  });
  it('removing boxes can lower the estimated shipping price by a whole weight step', () => {
    const p = buildRepackPreview({ ...base, selection: sel({ removeSellerBoxes: true }) });
    // 2,000 g → chargeable 2.0 kg; -240 g → 1.76 kg → rounds to 2.0 kg (no change); -80 g → 1.92 kg → 2.0 kg: no change at this weight
    expect(p.selected.shippingDeltaInr).toEqual({ min: 0, max: 0 });
    const heavier = buildRepackPreview({ ...base, items: [{ id: 'a', weightGrams: 2600 }], selection: sel({ removeSellerBoxes: true }) });
    // 2,600 g → 3.0 kg (₹3,400); -312 g → 2.288 → 2.5 kg (₹3,000); -104 g → 2.496 → 2.5 kg (₹3,000)
    expect(heavier.selected.shippingDeltaInr).toEqual({ min: -40_000, max: -40_000 });
    expect(heavier.selected.shippingAmountInr).toEqual({ min: 300_000, max: 300_000 });
  });
  it('adding weight can raise it', () => {
    const p = buildRepackPreview({ ...base, items: [{ id: 'a', weightGrams: 1950, fragile: true }], selection: sel({ fragileItemIds: ['a'] }) });
    // 1,950 g → 2.0 kg (₹2,600); +150 g → 2.1 kg → 2.5 kg (₹3,000)
    expect(p.selected.shippingDeltaInr).toEqual({ min: 40_000, max: 40_000 });
  });
  it('reports the selection together: fee lines, total, weight range and the weight with the choices', () => {
    const p = buildRepackPreview({ ...base, selection: sel({ removeSellerBoxes: true, fragileItemIds: ['a', 'c'] }) });
    expect(p.selected.lines.map((l) => l.option)).toEqual(['REMOVE_SELLER_BOXES', 'FRAGILE_PROTECTION']);
    expect(p.selected.feeInr).toBe(25_000 + 2 * 14_900);
    expect(p.selected.weightDeltaGrams).toEqual({ min: -240 + 300, max: -80 + 300 });
    expect(p.selected.estimatedWeightGrams).toEqual({ min: 2060, max: 2220 });
  });
  it('suggests the items the locker marks as fragile', () => {
    expect(buildRepackPreview({ ...base, selection: NO_REPACK }).fragileSuggestedItemIds).toEqual(['a', 'c']);
  });
  it('says nothing about shipping when the route has no estimate, and shows no shipping range for no choice', () => {
    const none = buildRepackPreview({ ...base, carriers: [], selection: sel({ giftPreparation: true }) });
    expect(none.options.every((o) => o.shippingDeltaInr === undefined)).toBe(true);
    expect(none.selected.shippingDeltaInr).toBeUndefined();
    expect(buildRepackPreview({ ...base, selection: NO_REPACK }).selected.shippingDeltaInr).toBeUndefined();
  });
  it('handles items with no weight yet without inventing numbers', () => {
    const p = buildRepackPreview({ ...base, items: [{ id: 'x' }], selection: sel({ removeSellerBoxes: true }) });
    expect(p.options[0]!.weightDeltaGrams).toEqual({ min: 0, max: 0 });
    expect(p.selected.estimatedWeightGrams).toEqual({ min: 0, max: 0 });
  });
});

describe('quotation lines for repacking', () => {
  const ctx = { config: DEFAULT_CONFIG };
  it('adds a line for each option from the pricing configuration', () => {
    const r = calculateQuotation({ applyPackagingFee: true, repack: true, fragileProtectionItems: 2, giftPreparation: true }, ctx);
    const by = (label: RegExp) => r.lines.find((l) => label.test(l.label));
    expect(by(/Forwarding/)!.amount).toBe(49_900);
    expect(by(/^Repacking$/)!.amount).toBe(25_000);
    expect(by(/Extra protection for fragile items \(2 ×/)!.amount).toBe(2 * DEFAULT_CONFIG.fragileProtectionPerItemInr);
    expect(by(/^Gift preparation$/)!.amount).toBe(19_900);
    expect(r.totalInr).toBe(49_900 + 25_000 + 29_800 + 19_900);
    expect(r.lines.every((l) => l.code === 'PACKAGING')).toBe(true);
  });
  it('adds nothing for options that are off or for zero items', () => {
    const r = calculateQuotation({ applyPackagingFee: true, fragileProtectionItems: 0 }, ctx);
    expect(r.lines).toHaveLength(1);
  });
  it('follows the configured prices', () => {
    const r = calculateQuotation({ fragileProtectionItems: 3, giftPreparation: true }, { config: { ...DEFAULT_CONFIG, fragileProtectionPerItemInr: 10_000, giftPackagingFromInr: 25_000 } });
    expect(r.totalInr).toBe(30_000 + 25_000);
  });
});
