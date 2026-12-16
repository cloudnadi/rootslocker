import { describe, expect, it } from 'vitest';
import { updateConfig } from '../services/config';
import { receivePackage, adminUpdateItem } from '../services/locker';
import { createAddress } from '../services/profile';
import { createQuotation } from '../services/quotations';
import { estimateSelection, requestConsolidation } from '../services/shipments';
import { ADMIN, customer, testDeps } from './helpers';

const actor = (id: string) => ({ type: 'CUSTOMER' as const, id });
const CARRIER = { code: 'DHL', name: 'DHL', enabled: true, volumetricDivisor: 5000, serviceLevels: [{ code: 'EXPRESS', name: 'Express' }], rateCard: [{ zone: 'JP', countries: ['JP'], baseInr: 100_000, perKgInr: 80_000, estimatedDays: { min: 3, max: 6 } }] };

async function setup() {
  const t = testDeps();
  await updateConfig(t.deps, { expectedVersion: 0, exchangeRates: { JPY: 0.5 }, carriers: [CARRIER] }, ADMIN);
  const u = await customer(t.deps, 'u1');
  const addr = await createAddress(t.deps, 'u1', { type: 'SHIPPING', name: 'A', line1: 'x', city: 'Tokyo', postalCode: '106-0032', country: 'JP', phone: '+81 90 0000 0000' });
  const make = async (productName: string, weightGrams: number, flags: string[] = []) => {
    const i = await receivePackage(t.deps, { lockerId: u.lockerId, noPhotosReason: 'test fixture', productName, weightGrams, condition: 'GOOD' }, ADMIN);
    return adminUpdateItem(t.deps, i.id, { expectedVersion: i.version, status: 'STORED', shippingEligibility: 'ALLOWED', ...(flags.length ? { restrictionFlags: flags } : {}) }, ADMIN);
  };
  const vase = await make('Brass vase', 1000, ['FRAGILE']);
  const saree = await make('Saree', 800);
  const lamp = await make('Glass lamp', 200, ['FRAGILE']);
  return { ...t, addr, vase, saree, lamp, ids: [vase.id, saree.id, lamp.id] };
}

describe('the ship-selected estimate with repacking options', () => {
  it('returns each option with its price, weight effect and shipping effect, from the pricing configuration', async () => {
    const { deps, ids, vase, lamp } = await setup();
    const est = await estimateSelection(deps, 'u1', { itemIds: ids, country: 'JP' });
    expect(est.totalWeightGrams).toBe(2000);
    expect(est.repack.options.map((o) => [o.option, o.feeInr])).toEqual([['REMOVE_SELLER_BOXES', 25_000], ['FRAGILE_PROTECTION', 14_900], ['GIFT_PREPARATION', 19_900]]);
    expect(est.repack.options[0]!.weightDeltaGrams).toEqual({ min: -240, max: -80 });
    expect(est.repack.options[1]).toMatchObject({ perItem: true, weightDeltaGrams: { min: 150, max: 150 } });
    expect(est.repack.options[2]).toMatchObject({ from: true, feeInr: 19_900 });
    expect(est.repack.fragileSuggestedItemIds.sort()).toEqual([vase.id, lamp.id].sort()); // marked fragile in the locker
    expect(est.repack.selected.feeInr).toBe(0); // nothing chosen yet
  });

  it('prices the current selection', async () => {
    const { deps, ids, vase, lamp } = await setup();
    const est = await estimateSelection(deps, 'u1', { itemIds: ids, country: 'JP', repackOptions: { removeSellerBoxes: true, fragileItemIds: [vase.id, lamp.id], giftPreparation: true } });
    expect(est.repack.selected.lines.map((l) => [l.option, l.amountInr])).toEqual([['REMOVE_SELLER_BOXES', 25_000], ['FRAGILE_PROTECTION', 29_800], ['GIFT_PREPARATION', 19_900]]);
    expect(est.repack.selected.feeInr).toBe(74_700);
    expect(est.repack.selected.weightDeltaGrams).toEqual({ min: -240 + 300 + 100, max: -80 + 300 + 100 });
    expect(est.repack.selected.estimatedWeightGrams).toEqual({ min: 2160, max: 2320 });
  });

  it('follows a change in the pricing configuration', async () => {
    const { deps, ids } = await setup();
    const cfg = await deps.repos.config.get();
    await updateConfig(deps, { expectedVersion: cfg.version, fragileProtectionPerItemInr: 20_000, giftPackagingFromInr: 29_900, repackFeeInr: 35_000, repackEffects: { removeBoxesWeightPct: { minPct: -20, maxPct: -10 }, fragileWeightGramsPerItem: 200, giftWeightGrams: 50 } }, ADMIN);
    const est = await estimateSelection(deps, 'u1', { itemIds: ids, country: 'JP' });
    expect(est.repack.options.map((o) => o.feeInr)).toEqual([35_000, 20_000, 29_900]);
    expect(est.repack.options[0]!.weightDeltaGrams).toEqual({ min: -400, max: -200 });
    expect(est.repack.options[1]!.weightDeltaGrams).toEqual({ min: 200, max: 200 });
    expect(est.repack.options[2]!.weightDeltaGrams).toEqual({ min: 50, max: 50 });
  });

  it('still understands the older single "repack" yes/no', async () => {
    const { deps, ids } = await setup();
    const est = await estimateSelection(deps, 'u1', { itemIds: ids, country: 'JP', repack: true });
    expect(est.repack.selected.lines.map((l) => l.option)).toEqual(['REMOVE_SELLER_BOXES']);
  });
});

describe('requesting shipping with repacking options', () => {
  it('stores the choices with the fee and weight estimate the customer was shown', async () => {
    const { deps, ids, addr, vase } = await setup();
    const { shipment } = (await requestConsolidation(deps, 'u1', { itemIds: ids, addressId: addr.id, acknowledgeWarnings: true, repackOptions: { removeSellerBoxes: true, fragileItemIds: [vase.id], giftPreparation: false } }, actor('u1'))) as { shipment: { id: string } };
    const s = await deps.repos.shipments.getOrThrow(shipment.id);
    expect(s.repackRequested).toBe(true);
    expect(s.repackOptions).toEqual({ removeSellerBoxes: true, fragileItemIds: [vase.id], giftPreparation: false, estimatedFeeInr: 25_000 + 14_900, estimatedWeightDeltaGrams: { min: -240 + 150, max: -80 + 150 } });
  });

  it('records no repacking when none is chosen', async () => {
    const { deps, ids, addr } = await setup();
    const { shipment } = (await requestConsolidation(deps, 'u1', { itemIds: ids, addressId: addr.id, acknowledgeWarnings: true }, actor('u1'))) as { shipment: { id: string } };
    const s = await deps.repos.shipments.getOrThrow(shipment.id);
    expect(s.repackRequested).toBe(false);
    expect(s.repackOptions).toBeUndefined();
  });

  it('treats the older "repack: true" as removing the seller boxes', async () => {
    const { deps, ids, addr } = await setup();
    const { shipment } = (await requestConsolidation(deps, 'u1', { itemIds: ids, addressId: addr.id, acknowledgeWarnings: true, repack: true }, actor('u1'))) as { shipment: { id: string } };
    const s = await deps.repos.shipments.getOrThrow(shipment.id);
    expect(s.repackRequested).toBe(true);
    expect(s.repackOptions).toMatchObject({ removeSellerBoxes: true, fragileItemIds: [], giftPreparation: false, estimatedFeeInr: 25_000 });
  });

  it('refuses extra protection for an item that is not in the shipment', async () => {
    const { deps, addr, vase, saree, lamp } = await setup();
    await expect(requestConsolidation(deps, 'u1', { itemIds: [saree.id], addressId: addr.id, repackOptions: { fragileItemIds: [vase.id] } }, actor('u1'))).rejects.toThrow(/in this shipment/);
    expect(lamp).toBeTruthy();
    expect((await deps.repos.shipments.listAll()).items).toHaveLength(0);
  });

  it('counts a gift preparation only choice as repacking', async () => {
    const { deps, ids, addr } = await setup();
    const { shipment } = (await requestConsolidation(deps, 'u1', { itemIds: ids, addressId: addr.id, acknowledgeWarnings: true, repackOptions: { giftPreparation: true } }, actor('u1'))) as { shipment: { id: string } };
    const s = await deps.repos.shipments.getOrThrow(shipment.id);
    expect(s.repackRequested).toBe(true);
    expect(s.repackOptions).toMatchObject({ giftPreparation: true, estimatedFeeInr: 19_900 });
  });
});

describe('the quotation for a repacked shipment', () => {
  it('has a line for each chosen option, priced from the configuration', async () => {
    const { deps, ids, addr, vase, lamp } = await setup();
    const { shipment } = (await requestConsolidation(deps, 'u1', { itemIds: ids, addressId: addr.id, acknowledgeWarnings: true, repackOptions: { removeSellerBoxes: true, fragileItemIds: [vase.id, lamp.id], giftPreparation: true } }, actor('u1'))) as { shipment: { id: string } };
    const q = await createQuotation(deps, { subjectType: 'SHIPMENT', subjectId: shipment.id, pricing: { applyPackagingFee: true, repack: true, fragileProtectionItems: 2, giftPreparation: true, internationalShippingInr: 300_000 }, carrierCode: 'DHL' }, ADMIN);
    expect(q.lines.map((l) => [l.code, l.label, l.amount])).toEqual([
      ['PACKAGING', 'Forwarding & consolidation', 24_900],
      ['PACKAGING', 'Repacking', 25_000],
      ['PACKAGING', expect.stringMatching(/^Extra protection for fragile items \(2 ×/), 29_800],
      ['PACKAGING', 'Gift preparation', 19_900],
      ['INTERNATIONAL_SHIPPING', 'International shipping', 300_000],
    ]);
  });
});

describe('repacking settings validation', () => {
  it('accepts sensible effects and refuses a swapped or positive percentage', async () => {
    const { deps } = testDeps();
    await expect(updateConfig(deps, { expectedVersion: 0, repackEffects: { removeBoxesWeightPct: { minPct: -4, maxPct: -12 }, fragileWeightGramsPerItem: 100, giftWeightGrams: 50 } }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
    await expect(updateConfig(deps, { expectedVersion: 0, repackEffects: { removeBoxesWeightPct: { minPct: -12, maxPct: 5 }, fragileWeightGramsPerItem: 100, giftWeightGrams: 50 } }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
    await expect(updateConfig(deps, { expectedVersion: 0, fragileProtectionPerItemInr: -1 }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
    const ok = await updateConfig(deps, { expectedVersion: 0, fragileProtectionPerItemInr: 12_000, repackEffects: { removeBoxesWeightPct: { minPct: -10, maxPct: -5 }, fragileWeightGramsPerItem: 120, giftWeightGrams: 60 } }, ADMIN);
    expect(ok.fragileProtectionPerItemInr).toBe(12_000);
    expect(ok.repackEffects.removeBoxesWeightPct).toEqual({ minPct: -10, maxPct: -5 });
  });
});

describe('the ship-selected estimate includes the shipping handling fee', () => {
  it('shows carrier + handling (the carrier\'s own %, platform minimum), and the shipment keeps both', async () => {
    const { deps, ids, addr } = await setup();
    const cfg = await deps.repos.config.get();
    await updateConfig(deps, { expectedVersion: cfg.version, carriers: [{ ...CARRIER, shippingHandlingFeePct: 12.5 }] }, ADMIN);
    const est = await estimateSelection(deps, 'u1', { itemIds: ids, country: 'JP' });
    // DHL test card: ₹1,000 + ₹800/kg × 2 kg = ₹2,600 carrier; 12.5% = ₹325, above the ₹99 minimum.
    expect(est.shippingOptions[0]).toMatchObject({ amountInr: 260_000, handlingFeeInr: 32_500, shippingChargeInr: 292_500 });
    expect(est.packagingFeeInr).toBe(24_900); // platform-wide forwarding fee
    const { shipment } = (await requestConsolidation(deps, 'u1', { itemIds: ids, addressId: addr.id, acknowledgeWarnings: true }, actor('u1'))) as { shipment: { id: string } };
    const saved = await deps.repos.shipments.get(shipment.id);
    expect(saved!.estimate).toMatchObject({ amountInr: 260_000, handlingFeeInr: 32_500, carrierCode: 'DHL' });
  });
});
