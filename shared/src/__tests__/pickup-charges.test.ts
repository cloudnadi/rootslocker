import { describe, expect, it } from 'vitest';
import { pickupChargesOf } from '../pricing';

describe('pickupChargesOf', () => {
  it('counts one pickup per reference and its courier charge once', () => {
    expect(pickupChargesOf([
      { pickupRef: 'PKP-1', pickupCarrierInr: 15_000 },
      { pickupRef: 'PKP-1', pickupCarrierInr: 15_000 },
      { pickupRef: 'PKP-2', pickupCarrierInr: 8_000 },
      { pickupRef: 'PKP-3' },
      {},
    ])).toEqual({ pickups: 3, carrierInr: 23_000 });
  });

  it('is zero for packages that were not picked up', () => {
    expect(pickupChargesOf([{}, { pickupRef: '  ' }])).toEqual({ pickups: 0, carrierInr: 0 });
  });
});
