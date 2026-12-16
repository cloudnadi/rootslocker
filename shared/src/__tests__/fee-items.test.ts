import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../config';
import { CHARGE_KINDS, DEFAULT_GST, DEFAULT_PLACE_RULES, DEFAULT_SAC_BY_KIND, chargeKindOf, computeInvoiceTax, withoutRetiredKinds, type GstSettings } from '../gst';
import { calculateQuotation, customerFacingLines } from '../pricing';

const g: GstSettings = { ...DEFAULT_GST, gstin: '32AAQCR4888L1ZJ', stateCode: '32', lutNumber: 'AD320000000000X' };

describe('local pickup fee', () => {
  it('adds no line while no fee is configured', () => {
    const { lines } = calculateQuotation({ localPickups: 1 }, { config: DEFAULT_CONFIG });
    expect(lines).toEqual([]);
  });

  it('charges the configured arrangement fee per pickup on its own line type', () => {
    const config = { ...DEFAULT_CONFIG, localPickupFeeInr: 25000 };
    expect(calculateQuotation({ localPickups: 1 }, { config }).lines).toEqual([{ code: 'LOCAL_PICKUP', label: 'Pickup arrangement fee', amount: 25000 }]);
    const two = calculateQuotation({ localPickups: 2 }, { config }).lines;
    expect(two).toEqual([{ code: 'LOCAL_PICKUP', label: 'Pickup arrangement fee (2 × 250)', amount: 50000 }]);
  });

  it('adds the courier\'s actual charge as a domestic courier line (at least one pickup), shown to customers as one Pickup line', () => {
    const config = { ...DEFAULT_CONFIG, localPickupFeeInr: 9900 };
    const { lines } = calculateQuotation({ pickupCarrierInr: 18000 }, { config });
    expect(lines).toEqual([
      { code: 'DOMESTIC_SHIPPING', label: 'Pickup service (carrier charge)', amount: 18000 },
      { code: 'LOCAL_PICKUP', label: 'Pickup arrangement fee', amount: 9900 },
    ]);
    expect(chargeKindOf({ code: 'DOMESTIC_SHIPPING', description: 'Pickup service (carrier charge)' })).toBe('DOMESTIC_COURIER');
    expect(customerFacingLines([{ code: 'PACKAGING', label: 'Forwarding & consolidation', amount: 24900 }, ...lines])).toEqual([
      { code: 'PACKAGING', label: 'Forwarding & consolidation', amount: 24900 },
      { code: 'LOCAL_PICKUP', label: 'Pickup', amount: 27900 },
    ]);
    // Carrier charge only (no arrangement fee configured): still one Pickup line.
    expect(customerFacingLines(calculateQuotation({ pickupCarrierInr: 18000 }, { config: DEFAULT_CONFIG }).lines)).toEqual([{ code: 'LOCAL_PICKUP', label: 'Pickup', amount: 18000 }]);
  });

  it('is its own GST kind with a SAC code, taxed in Kerala for a customer abroad', () => {
    expect(chargeKindOf({ code: 'LOCAL_PICKUP', description: 'Local pickup' })).toBe('LOCAL_PICKUP');
    // A pickup staff typed in as an other charge is recognised too.
    expect(chargeKindOf({ code: 'OTHER', description: 'Pickup from seller in Kochi' })).toBe('LOCAL_PICKUP');
    expect(DEFAULT_SAC_BY_KIND.LOCAL_PICKUP).toBe('996511');
    const r = computeInvoiceTax([{ code: 'LOCAL_PICKUP', description: 'Local pickup', amount: 29500 }], g, { customer: { country: 'JP' } });
    expect(r.lines[0]).toMatchObject({ kind: 'LOCAL_PICKUP', sac: '996511', taxStatus: 'INTRA_STATE' });
  });
});

describe('delayed collection is storage', () => {
  it('is no longer a separate kind', () => {
    expect(CHARGE_KINDS).not.toContain('DELAYED_COLLECTION');
    expect(chargeKindOf({ code: 'STORAGE', description: 'Delayed collection (10 days)' })).toBe('STORAGE');
    expect(chargeKindOf({ code: 'OTHER', description: 'Late collection fee' })).toBe('STORAGE');
  });

  it('drops the retired kind from saved settings', () => {
    expect(withoutRetiredKinds({ ...DEFAULT_PLACE_RULES.abroad, DELAYED_COLLECTION: 'SUPPLIER' })).toEqual(DEFAULT_PLACE_RULES.abroad);
    expect(withoutRetiredKinds(undefined)).toBeUndefined();
  });
});
