import { describe, expect, it } from 'vitest';
import type { CarrierConfig } from '../config';
import { estimateInternationalShipping } from '../pricing';
import { DHL_EXPRESS_2026_BENCHMARK, isDatasetUsable, type RateDataset } from '../shipping-rates';
import {
  chargeableWeightKg,
  estimateShipment,
  shippingHandlingFee,
  validateShipmentInput,
  volumetricWeightKg,
  zoneRateInr,
  type EstimateContext,
  type ShipmentEstimateInput,
} from '../shipping-estimates';

const HANDLING = { pct: 10, minInr: 35000 };
const dev: EstimateContext = { stage: 'dev', handlingFee: HANDLING };
const prod: EstimateContext = { stage: 'production', handlingFee: HANDLING };
const parcel = (o: Partial<ShipmentEstimateInput> = {}): ShipmentEstimateInput => ({
  destinationCountry: 'JP',
  actualWeightKg: 2,
  dimensionsCm: { lengthCm: 30, widthCm: 20, heightCm: 15 },
  contents: 'GENERAL',
  service: 'EXPRESS',
  ...o,
});

describe('chargeable weight', () => {
  it('compares actual and volumetric weight and rounds up to the carrier step', () => {
    expect(volumetricWeightKg({ lengthCm: 40, widthCm: 30, heightCm: 20 }, 5000)).toBe(4.8);
    expect(chargeableWeightKg(3, { lengthCm: 40, widthCm: 30, heightCm: 20 }, { divisor: 5000, roundUpToKg: 0.5 })).toBe(5);
    expect(chargeableWeightKg(2, { lengthCm: 30, widthCm: 20, heightCm: 15 }, { divisor: 5000, roundUpToKg: 0.5 })).toBe(2);
    expect(chargeableWeightKg(2.01, undefined, { divisor: 5000, roundUpToKg: 0.5 })).toBe(2.5);
    expect(chargeableWeightKg(2.0000000001, undefined, { divisor: 5000, roundUpToKg: 0.5 })).toBe(2);
  });

  it('does not assume one divisor for every carrier', () => {
    expect(volumetricWeightKg({ lengthCm: 50, widthCm: 40, heightCm: 30 }, 5000)).toBe(12);
    expect(volumetricWeightKg({ lengthCm: 50, widthCm: 40, heightCm: 30 }, 6000)).toBe(10);
  });
});

describe('handling fee', () => {
  it('is max(10% of carrier cost, ₹350)', () => {
    expect(shippingHandlingFee(886700, HANDLING)).toBe(88670);
    expect(shippingHandlingFee(200000, HANDLING)).toBe(35000);
    expect(() => shippingHandlingFee(-1, HANDLING)).toThrow();
  });
});

describe('estimate classification', () => {
  it('labels DHL figures as a public tariff benchmark with handling fee shown separately', () => {
    const [s] = estimateShipment(parcel(), dev).services;
    expect(s).toMatchObject({
      estimateType: 'published_tariff_benchmark',
      carrierAmountInr: 997500,
      handlingFeeInr: 99750,
      totalBeforeTaxesInr: 1097250,
      illustrative: true,
      chargeableWeightKg: 2,
      chargeableWeightConfirmed: false,
      rateSource: { title: 'DHL Express Service & Rate Guide India 2026' },
    });
    expect(s!.excluded).toEqual(expect.arrayContaining(['carrierSurcharges', 'dutiesTaxes']));
  });

  it('uses each seeded benchmark row exactly', () => {
    const amount = (country: string, kg: number) => estimateShipment(parcel({ destinationCountry: country, actualWeightKg: kg, dimensionsCm: undefined }), dev).services[0]!.carrierAmountInr;
    expect(amount('AE', 10)).toBe(1465400);
    expect(amount('CA', 5)).toBe(1421300);
    expect(amount('GB', 2)).toBe(862300);
  });

  it('never prices weights between rows or routes without data', () => {
    const between = estimateShipment(parcel({ actualWeightKg: 3 }), dev).services[0]!;
    expect(between).toMatchObject({ estimateType: 'quote_required', quoteRequiredReason: 'WEIGHT_NOT_COVERED', chargeableWeightKg: 3 });
    expect(between.carrierAmountInr).toBeUndefined();
    // A big box makes a 2 kg parcel bill as 4.8 → 5 kg: priced at the 5 kg row, not the 2 kg row.
    const bulky = estimateShipment(parcel({ dimensionsCm: { lengthCm: 40, widthCm: 30, heightCm: 20 } }), dev).services[0]!;
    expect(bulky).toMatchObject({ chargeableWeightKg: 5, carrierAmountInr: 1582800 });
    expect(estimateShipment(parcel({ destinationCountry: 'DE' }), dev).services[0]).toMatchObject({ estimateType: 'quote_required', quoteRequiredReason: 'DESTINATION_NOT_COVERED' });
  });

  it('never fabricates economy prices', () => {
    const r = estimateShipment(parcel({ service: 'COMPARE' }), dev);
    expect(r.services.map((s) => [s.serviceType, s.estimateType])).toEqual([
      ['ECONOMY', 'quote_required'],
      ['EXPRESS', 'published_tariff_benchmark'],
    ]);
    expect(r.services[0]!.carrierAmountInr).toBeUndefined();
  });

  it('hides unvalidated benchmarks in production', () => {
    expect(isDatasetUsable(DHL_EXPRESS_2026_BENCHMARK, 'production')).toBe(false);
    expect(estimateShipment(parcel(), prod).services[0]).toMatchObject({ estimateType: 'quote_required', quoteRequiredReason: 'NO_RATE_DATA' });
    const validated: RateDataset = { ...DHL_EXPRESS_2026_BENCHMARK, validation: { status: 'VALIDATED', by: 'ops', on: '2026-10-20' } };
    expect(estimateShipment(parcel(), { ...prod, datasets: [validated] }).services[0]!.estimateType).toBe('published_tariff_benchmark');
  });

  it('prefers verified rates, and drops them once expired', () => {
    const verified: RateDataset = {
      ...DHL_EXPRESS_2026_BENCHMARK, id: 'contract', kind: 'VERIFIED_RATE', validUntil: '2026-12-31',
      validation: { status: 'VALIDATED' }, volumetric: { divisor: 5000, roundUpToKg: 0.5, verified: true },
      rates: { JP: { byWeightKg: { 2: 800000 } } },
    };
    const ctx = { ...prod, datasets: [DHL_EXPRESS_2026_BENCHMARK, verified], today: new Date('2026-11-01') };
    expect(estimateShipment(parcel(), ctx).services[0]).toMatchObject({ estimateType: 'verified_quote', carrierAmountInr: 800000, illustrative: false, chargeableWeightConfirmed: true });
    expect(estimateShipment(parcel(), { ...ctx, today: new Date('2027-01-02') }).services[0]!.estimateType).toBe('quote_required');
  });

  it('uses admin-configured rate cards as configured estimates', () => {
    const carriers: CarrierConfig[] = [{ code: 'INDIA_POST', name: 'India Post', enabled: true, serviceLevels: [{ code: 'EMS', name: 'EMS' }], volumetricDivisor: 5000, rateCard: [{ zone: 'A', countries: ['JP'], baseInr: 50000, perKgInr: 40000, estimatedDays: { min: 7, max: 14 } }] }];
    const s = estimateShipment(parcel({ service: 'ECONOMY' }), { ...prod, carriers }).services[0]!;
    expect(s).toMatchObject({ estimateType: 'configured_estimate', carrierAmountInr: 130000, handlingFeeInr: 35000, illustrative: true });
  });

  it('flags contents that need a manual review', () => {
    expect(estimateShipment(parcel({ contents: 'FOOD_SPECIAL' }), dev).reviewReasons).toContain('contents.FOOD_SPECIAL');
    expect(estimateShipment(parcel({ dimensionsCm: undefined }), dev).reviewReasons).toContain('dimensionsMissing');
  });
});

describe('input validation', () => {
  it('validates weight, dimensions, PIN and postcodes per country', () => {
    expect(validateShipmentInput(parcel())).toEqual([]);
    expect(validateShipmentInput(parcel({ actualWeightKg: 0, dimensionsCm: { lengthCm: -1, widthCm: 10, heightCm: 10 } })).map((i) => i.field)).toEqual(['actualWeightKg', 'lengthCm']);
    expect(validateShipmentInput(parcel({ destinationPostcode: 'ABC' }))).toEqual([{ field: 'destinationPostcode', code: 'invalidPostcode' }]);
    expect(validateShipmentInput(parcel({ destinationCountry: 'GB', destinationPostcode: 'SW1A 1AA' }))).toEqual([]);
    expect(validateShipmentInput(parcel({ destinationCountry: 'CA', destinationPostcode: 'K1A 0B1' }))).toEqual([]);
    expect(validateShipmentInput(parcel(), { requirePostcode: true, requireOriginPin: true }).map((i) => i.field)).toEqual(['originPin', 'destinationPostcode']);
    expect(validateShipmentInput(parcel({ destinationCountry: 'AE' }), { requirePostcode: true })).toEqual([]);
    expect(validateShipmentInput(parcel({ originPin: '012345' }))).toEqual([{ field: 'originPin', code: 'invalidPin' }]);
    expect(validateShipmentInput(parcel({ destinationCountry: 'IN' }))[0]!.field).toBe('destinationCountry');
  });
});

describe('weight-step rate cards', () => {
  const steps = [
    { upToKg: 0.5, amountInr: 300000 },
    { upToKg: 1, amountInr: 380000 },
    { upToKg: 1.5, amountInr: 460000 },
    { upToKg: 2, amountInr: 540000 },
    { upToKg: 5, amountInr: 900000 },
  ];
  const zone = { zone: 'Japan', countries: ['JP'], steps, estimatedDays: { min: 3, max: 5 } };
  const fedex: CarrierConfig = { code: 'FEDEX', name: 'FedEx', enabled: true, serviceLevels: [{ code: 'IP', name: 'International Priority' }], volumetricDivisor: 5000, rateCard: [zone] };

  it('uses the step at or above the chargeable weight, and nothing above the last step', () => {
    expect(zoneRateInr(zone, 0.5)).toBe(300000);
    expect(zoneRateInr(zone, 1.5)).toBe(460000);
    expect(zoneRateInr(zone, 3)).toBe(900000); // between rows → the next step up, as tariff bands work
    expect(zoneRateInr(zone, 5.5)).toBeUndefined();
    expect(zoneRateInr({ zone: 'L', countries: ['JP'], baseInr: 100000, perKgInr: 40000, estimatedDays: { min: 1, max: 2 } }, 2.5)).toBe(200000);
  });

  it('prices the calculator from steps and asks for a quote beyond the table', () => {
    const ctx = { ...prod, carriers: [fedex] };
    expect(estimateShipment(parcel({ actualWeightKg: 1.2, dimensionsCm: undefined }), ctx).services[0]).toMatchObject({ estimateType: 'configured_estimate', chargeableWeightKg: 1.5, carrierAmountInr: 460000, handlingFeeInr: 46000 });
    expect(estimateShipment(parcel({ actualWeightKg: 7, dimensionsCm: undefined }), ctx).services[0]).toMatchObject({ estimateType: 'quote_required', quoteRequiredReason: 'WEIGHT_NOT_COVERED', chargeableWeightKg: 7 });
  });

  it('honours a carrier-specific weight step', () => {
    const ctx = { ...prod, carriers: [{ ...fedex, weightStepKg: 1 }] };
    expect(estimateShipment(parcel({ actualWeightKg: 1.2, dimensionsCm: undefined }), ctx).services[0]).toMatchObject({ chargeableWeightKg: 2, carrierAmountInr: 540000 });
  });

  it('the account shipment estimate uses the same steps and skips uncovered weights', () => {
    expect(estimateInternationalShipping({ weightGrams: 1200, country: 'JP' }, [fedex])).toEqual([
      expect.objectContaining({ carrierCode: 'FEDEX', chargeableWeightGrams: 1500, amountInr: 460000 }),
    ]);
    expect(estimateInternationalShipping({ weightGrams: 6000, country: 'JP' }, [fedex])).toEqual([]);
  });
});
