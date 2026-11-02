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
    // Fuel is on file (0%), so only the other carrier surcharges are listed as not included.
    expect(s!.excluded).toEqual(expect.arrayContaining(['otherCarrierSurcharges', 'dutiesTaxes']));
    expect(s!.excluded).not.toContain('carrierSurcharges');
  });

  it('uses each seeded benchmark row exactly', () => {
    const amount = (country: string, kg: number) => estimateShipment(parcel({ destinationCountry: country, actualWeightKg: kg, dimensionsCm: undefined }), dev).services[0]!.carrierAmountInr;
    expect(amount('AE', 10)).toBe(1465400);
    expect(amount('CA', 5)).toBe(1421300);
    expect(amount('GB', 2)).toBe(862300);
  });

  it('never gives one made-up price to a weight between rows, and asks for a quote where there is no data', () => {
    const between = estimateShipment(parcel({ actualWeightKg: 3, dimensionsCm: undefined }), dev).services[0]!;
    expect(between.estimateType).toBe('estimated_range'); // a labelled range, not a single figure
    // Above the heaviest published row there is no upper neighbour, so no range either.
    const heavy = estimateShipment(parcel({ actualWeightKg: 23, dimensionsCm: undefined }), dev).services[0]!;
    expect(heavy).toMatchObject({ estimateType: 'quote_required', quoteRequiredReason: 'WEIGHT_NOT_COVERED', chargeableWeightKg: 23 });
    expect(heavy.carrierAmountInr).toBeUndefined();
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

describe('vendor rate cards', () => {
  const us = (steps: CarrierConfig['rateCard'][number]['steps'], days = { min: 6, max: 10 }) => [{ zone: 'USA', countries: ['US'], steps, estimatedDays: days }];
  const express: CarrierConfig = {
    code: 'USA_EXPRESS_DP', name: 'USA Express (duty paid)', serviceType: 'EXPRESS', vendor: 'Vendor A', dutiesIncluded: true,
    enabled: true, serviceLevels: [{ code: 'DDP', name: 'Duty paid' }], volumetricDivisor: 5000, weightStepKg: 1,
    rateCard: us([{ upToKg: 1, amountInr: 289700 }, { upToKg: 10, amountInr: 1090300 }, { upToKg: 20, ratePerKgInr: 105000 }]),
  };
  const economy: CarrierConfig = {
    code: 'USA_ECONOMY_DP', name: 'USA Economy (duty paid)', serviceType: 'ECONOMY', dutiesIncluded: true, validUntil: '2026-10-31',
    enabled: true, serviceLevels: [{ code: 'DDP', name: 'Duty paid' }], volumetricDivisor: 5000, weightStepKg: 1,
    extraCharges: ['₹750 per item for ghee and electronic items'],
    rateCard: us([{ fromKg: 6, upToKg: 20, ratePerKgInr: 125000 }], { min: 8, max: 12 }),
  };
  const usParcel = (kg: number) => parcel({ destinationCountry: 'US', actualWeightKg: kg, dimensionsCm: undefined, service: 'COMPARE' });
  const october = new Date('2026-10-22T10:00:00Z');

  it('supports per-kg steps and a minimum weight', () => {
    const zone = economy.rateCard[0]!;
    expect(zoneRateInr(zone, 5)).toBeUndefined();
    expect(zoneRateInr(zone, 6)).toBe(750000);
    expect(zoneRateInr(express.rateCard[0]!, 11)).toBe(1155000);
  });

  it('prices custom services by their service type, with duties and extra charges shown', () => {
    const r = estimateShipment(usParcel(10.4), { ...prod, carriers: [express, economy], today: october });
    const exp = r.services.find((s) => s.serviceType === 'EXPRESS')!;
    const eco = r.services.find((s) => s.serviceType === 'ECONOMY')!;
    expect(exp).toMatchObject({ estimateType: 'configured_estimate', chargeableWeightKg: 11, carrierAmountInr: 1155000, carrierName: 'USA Express (duty paid)', dutiesIncluded: true, transit: { min: 6, max: 10 } });
    expect(exp.included).toContain('destinationDuties');
    expect(eco).toMatchObject({ carrierAmountInr: 1375000, extraCharges: ['₹750 per item for ghee and electronic items'], transit: { min: 8, max: 12 } });
    expect(JSON.stringify(r)).not.toContain('Vendor A');
  });

  it('asks for a quote below the minimum weight', () => {
    const r = estimateShipment(usParcel(3), { ...prod, carriers: [economy], today: october });
    expect(r.services.find((s) => s.serviceType === 'ECONOMY')).toMatchObject({ estimateType: 'quote_required', quoteRequiredReason: 'WEIGHT_NOT_COVERED' });
  });

  it('drops a rate card after its valid-until date', () => {
    const r = estimateShipment(usParcel(8), { ...prod, carriers: [economy], today: new Date('2026-11-01T00:00:00Z') });
    expect(r.services.find((s) => s.serviceType === 'ECONOMY')).toMatchObject({ estimateType: 'quote_required' });
    expect(estimateShipment(usParcel(8), { ...prod, carriers: [economy], today: new Date('2026-10-31T23:00:00Z') }).services[0]!.carrierAmountInr).toBe(1000000);
  });

  it('shows the cheapest service of each speed', () => {
    const dearer: CarrierConfig = { ...express, code: 'USA_EXPRESS_B', name: 'Other express', rateCard: us([{ upToKg: 20, ratePerKgInr: 400000 }]) };
    const r = estimateShipment(parcel({ destinationCountry: 'US', actualWeightKg: 1, dimensionsCm: undefined }), { ...prod, carriers: [dearer, express] });
    expect(r.services[0]).toMatchObject({ carrierName: 'USA Express (duty paid)', carrierAmountInr: 289700 });
  });

  it('prefers configured vendor rates over the public benchmark', () => {
    const jp: CarrierConfig = { ...express, dutiesIncluded: undefined, rateCard: [{ zone: 'Japan', countries: ['JP'], steps: [{ upToKg: 5, amountInr: 500000 }], estimatedDays: { min: 5, max: 8 } }] };
    expect(estimateShipment(parcel({ dimensionsCm: undefined }), { ...dev, carriers: [jp] }).services[0]).toMatchObject({ estimateType: 'configured_estimate', carrierAmountInr: 500000 });
  });
});

// ---------------------------------------------------------------------------
// Phase 2: billing arithmetic, range fallback, fuel surcharge, currency
// ---------------------------------------------------------------------------

describe('Japan, 5 kg, Medium box (35 × 30 × 25 cm)', () => {
  const medium = { lengthCm: 35, widthCm: 30, heightCm: 25 };
  const run = (o: Partial<ShipmentEstimateInput> = {}) => estimateShipment(parcel({ actualWeightKg: 5, dimensionsCm: medium, service: 'COMPARE', ...o }), dev);

  it('bills volumetric 5.25 kg as 5.5 kg (carriers bill in 0.5 kg steps)', () => {
    const r = run();
    expect(r.billing).toEqual({ actualKg: 5, volumetricKg: 5.25, divisor: 5000, stepKg: 0.5, chargeableKg: 5.5 });
    expect(r.services[1]!.chargeableWeightKg).toBe(5.5);
  });

  it('shows Express as a range between the 5 kg and 10 kg published rates, never an empty result', () => {
    const express = run().services.find((s) => s.serviceType === 'EXPRESS')!;
    expect(express).toMatchObject({ estimateType: 'estimated_range', rangeFromKg: 5, rangeToKg: 10, carrierAmountInr: 1582800, carrierAmountMaxInr: 2264800, illustrative: true });
    // Handling is worked out on each end, and shown apart from the carrier charge.
    expect(express.handlingFeeInr).toBe(158280);
    expect(express.handlingFeeMaxInr).toBe(226480);
    expect(express.totalBeforeTaxesInr).toBe(1582800 + 158280);
    expect(express.totalBeforeTaxesMaxInr).toBe(2264800 + 226480);
  });

  it('asks for a quote for Economy, which has no data at all, and still explains the billing', () => {
    const economy = run().services.find((s) => s.serviceType === 'ECONOMY')!;
    expect(economy).toMatchObject({ estimateType: 'quote_required', quoteRequiredReason: 'NO_RATE_DATA', chargeableWeightKg: 5.5, volumetricWeightKg: 5.25 });
  });
});

describe('range fallback', () => {
  const ds = (byWeightKg: Record<number, number>, fuel?: { pct: number; asOf: string; source: string }): RateDataset => ({
    ...DHL_EXPRESS_2026_BENCHMARK, id: 'test', rates: { JP: { byWeightKg } }, fuelSurcharge: fuel,
  });
  const at = (kg: number, d: RateDataset) => estimateShipment(parcel({ actualWeightKg: kg, dimensionsCm: undefined }), { ...dev, datasets: [d] }).services[0]!;

  it('uses the exact step when it exists', () => {
    expect(at(5.5, ds({ 5: 100000, 5.5: 110000, 6: 120000 }))).toMatchObject({ estimateType: 'published_tariff_benchmark', carrierAmountInr: 110000 });
  });
  it('runs between the nearest published steps either side', () => {
    expect(at(5.5, ds({ 5: 100000, 7: 140000 }))).toMatchObject({ estimateType: 'estimated_range', rangeFromKg: 5, rangeToKg: 7, carrierAmountInr: 100000, carrierAmountMaxInr: 140000 });
  });
  it('gives no range below the first step or above the last', () => {
    expect(at(1, ds({ 5: 100000, 7: 140000 })).estimateType).toBe('quote_required');
    expect(at(23, ds({ 5: 100000, 7: 140000 })).estimateType).toBe('quote_required');
  });
});

describe('fuel surcharge', () => {
  const withFuel: RateDataset = { ...DHL_EXPRESS_2026_BENCHMARK, id: 'fuel', fuelSurcharge: { pct: 20, asOf: '2026-11-01', source: 'test' } };
  it('is its own line and part of the total when the carrier percentage is on file', () => {
    const s = estimateShipment(parcel({ actualWeightKg: 2, dimensionsCm: undefined }), { ...dev, datasets: [withFuel] }).services[0]!;
    expect(s.fuelSurcharge).toEqual({ pct: 20, asOf: '2026-11-01', amountInr: 199500 });
    expect(s.totalBeforeTaxesInr).toBe(997500 + 99750 + 199500);
    expect(s.included).toContain('fuelSurcharge');
  });
  it('is absent (and says so) when no percentage is on file', () => {
    const none: RateDataset = { ...DHL_EXPRESS_2026_BENCHMARK, id: 'nofuel', fuelSurcharge: undefined };
    const s = estimateShipment(parcel({ actualWeightKg: 2, dimensionsCm: undefined }), { ...dev, datasets: [none] }).services[0]!;
    expect(s.fuelSurcharge).toBeUndefined();
    expect(s.totalBeforeTaxesInr).toBe(997500 + 99750);
  });
  it('is 0% as of 2 Nov 2026 in the shipped DHL data: shown as a ₹0 line, total unchanged', () => {
    expect(DHL_EXPRESS_2026_BENCHMARK.fuelSurcharge).toMatchObject({ pct: 0, asOf: '2026-11-02' });
    const s = estimateShipment(parcel({ actualWeightKg: 2, dimensionsCm: undefined }), dev).services[0]!;
    expect(s.fuelSurcharge).toEqual({ pct: 0, asOf: '2026-11-02', amountInr: 0 });
    expect(s.totalBeforeTaxesInr).toBe(997500 + 99750);
    expect(s.included).toContain('fuelSurcharge');
  });
  it('applies to both ends of a range', () => {
    const s = estimateShipment(parcel({ actualWeightKg: 5.5, dimensionsCm: undefined }), { ...dev, datasets: [withFuel] }).services[0]!;
    expect(s.fuelSurcharge).toMatchObject({ amountInr: Math.round(1582800 * 0.2), amountMaxInr: Math.round(2264800 * 0.2) });
  });
});
