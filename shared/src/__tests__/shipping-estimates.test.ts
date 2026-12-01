import { describe, expect, it } from 'vitest';
import type { CarrierConfig } from '../config';
import { estimateInternationalShipping, calculateQuotation } from '../pricing';
import { shippingHandlingFor, shippingHandlingPctText } from '../config';
import { TRANSIT_ESTIMATES } from '../site';
import { RATE_DATASETS, isDatasetUsable, type RateDataset } from '../shipping-rates';
import {
  chargeableWeightKg,
  allInTotal,
  feeGstInr,
  estimateShipment,
  fromPrice,
  estimateLabel,
  serviceFeeInr,
  shippingHandlingFee,
  validateShipmentInput,
  volumetricWeightKg,
  zoneRateInr,
  type EstimateContext,
  type ShipmentEstimateInput,
} from '../shipping-estimates';

const HANDLING = { pct: 10, minInr: 35000 };
// The older tests are about the DHL benchmark and the one India Post EMS quote; FedEx and the India Post parcel card have their own tests below.
// The shipped DHL card is now a validated, dated account rate. These tests are about benchmark classification, so they use its rows
// relabelled as an unvalidated public benchmark (no dates, no fuel, volumetric not verified) instead of the shipped labels.
const DHL_EXPRESS_2026_BENCHMARK: RateDataset = {
  ...RATE_DATASETS.find((d) => d.carrierCode === 'DHL')!,
  kind: 'PUBLIC_BENCHMARK',
  validation: { status: 'UNVALIDATED' },
  volumetric: { divisor: 5000, roundUpToKg: 0.5, verified: false },
  fuelIncluded: undefined,
  fuelSurcharge: undefined,
  validFrom: undefined,
  validUntil: undefined,
};
const FIXTURE_DATASETS = [DHL_EXPRESS_2026_BENCHMARK, ...RATE_DATASETS.filter((d) => d.serviceName === 'EMS')];
const dev: EstimateContext = { stage: 'dev', handlingFee: HANDLING, datasets: FIXTURE_DATASETS };
const prod: EstimateContext = { stage: 'production', handlingFee: HANDLING, datasets: FIXTURE_DATASETS };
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
      handlingFeeInr: 99800, // ₹997.50 rounded to whole rupees
      totalBeforeTaxesInr: 1097300,
      illustrative: true,
      chargeableWeightKg: 2,
      chargeableWeightConfirmed: false,
      rateSource: { title: 'DHL Express Service & Rate Guide India 2026' },
    });
    // No fuel percentage is on file (0% is hidden), so carrier surcharges are listed as not included.
    expect(s!.excluded).toEqual(expect.arrayContaining(['carrierSurcharges', 'dutiesTaxes']));
    expect(s!.excluded).not.toContain('otherCarrierSurcharges');
  });

  it('uses each seeded benchmark row exactly', () => {
    const amount = (country: string, kg: number) => estimateShipment(parcel({ destinationCountry: country, actualWeightKg: kg, dimensionsCm: undefined }), dev).services[0]!.carrierAmountInr;
    expect(amount('AE', 10)).toBe(1465400);
    expect(amount('CA', 5)).toBe(1421300);
    expect(amount('GB', 2)).toBe(862300);
  });

  it('gives one exact price for every 0.5 kg step up to 30 kg, and asks for a quote beyond or where there is no data', () => {
    // Every step from 0.5 to 30 kg has a row, so there is never a range inside that span.
    for (let kg = 0.5; kg <= 30; kg += 0.5) {
      const s = estimateShipment(parcel({ actualWeightKg: kg, dimensionsCm: undefined }), dev).services[0]!;
      expect(s.estimateType, `${kg} kg`).toBe('published_tariff_benchmark');
    }
    // Above the heaviest row there is no upper neighbour, so no range either.
    const heavy = estimateShipment(parcel({ actualWeightKg: 31, dimensionsCm: undefined }), dev).services[0]!;
    expect(heavy).toMatchObject({ estimateType: 'quote_required', quoteRequiredReason: 'WEIGHT_NOT_COVERED', chargeableWeightKg: 31 });
    expect(heavy.carrierAmountInr).toBeUndefined();
    // A big box makes a 2 kg parcel bill as 4.8 → 5 kg: priced at the 5 kg row, not the 2 kg row.
    const bulky = estimateShipment(parcel({ dimensionsCm: { lengthCm: 40, widthCm: 30, heightCm: 20 } }), dev).services[0]!;
    expect(bulky).toMatchObject({ chargeableWeightKg: 5, carrierAmountInr: 1582800 });
    expect(estimateShipment(parcel({ destinationCountry: 'DE' }), dev).services[0]).toMatchObject({ estimateType: 'quote_required', quoteRequiredReason: 'DESTINATION_NOT_COVERED' });
  });

  it('prices Economy only where a supplied rate exists, and never fabricates one elsewhere', () => {
    // 2 kg to Japan: India Post parcels start at 5 kg and the EMS quote was removed, so Economy asks for a quote.
    const jp = estimateShipment(parcel({ service: 'COMPARE' }), dev);
    expect(jp.services.map((s) => [s.serviceType, s.estimateType])).toEqual([['ECONOMY', 'quote_required'], ['EXPRESS', 'published_tariff_benchmark']]);
    // A destination with no Economy data at all stays "quote required".
    expect(estimateShipment(parcel({ destinationCountry: 'GB', service: 'ECONOMY' }), dev).services[0]).toMatchObject({ estimateType: 'quote_required' });
  });
  it('hides the unvalidated Economy rates in production', () => {
    expect(estimateShipment(parcel({ service: 'ECONOMY' }), prod).services[0]!.estimateType).toBe('quote_required');
  });
  it('gives a "from" price only for destinations with at least one priced weight band', () => {
    expect(fromPrice('ECONOMY', 'JP', dev)).toBeUndefined();
    expect(fromPrice('ECONOMY', 'US', dev)).toBeUndefined(); // the older fixture has no parcel card; the shipped data is tested below
    expect(fromPrice('ECONOMY', 'GB', dev)).toBeUndefined();
    expect(fromPrice('ECONOMY', 'JP', prod)).toBeUndefined();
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

  it('takes typed weights in 0.5 kg steps only (BUG-015)', () => {
    for (const kg of [0.5, 1, 1.5, 2.5, 7, 69.5, 70]) expect(validateShipmentInput(parcel({ actualWeightKg: kg }))).toEqual([]);
    for (const kg of [0.05, 0.1, 0.25, 1.2, 7.3, 2.55]) expect(validateShipmentInput(parcel({ actualWeightKg: kg }))).toEqual([{ field: 'actualWeightKg', code: 'halfKgSteps' }]);
    expect(validateShipmentInput(parcel({ actualWeightKg: 70.5 }))).toEqual([{ field: 'actualWeightKg', code: 'tooHeavy' }]);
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
    expect(exp).toMatchObject({ estimateType: 'configured_estimate', chargeableWeightKg: 11, carrierAmountInr: 1155000, carrierName: 'USA Express (duty paid)', dutiesIncluded: true, transit: TRANSIT_ESTIMATES.EXPRESS });
    expect(exp.included).toContain('destinationDuties');
    expect(eco).toMatchObject({ carrierAmountInr: 1375000, extraCharges: ['₹750 per item for ghee and electronic items'], transit: TRANSIT_ESTIMATES.ECONOMY });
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

  it('shows Express as one exact price for 5.5 kg, not a range', () => {
    const express = run().services.find((s) => s.serviceType === 'EXPRESS')!;
    expect(express).toMatchObject({ estimateType: 'published_tariff_benchmark', carrierAmountInr: 1651000, illustrative: true });
    expect(express.carrierAmountMaxInr).toBeUndefined();
    expect(express.rangeFromKg).toBeUndefined();
    // Handling is shown apart from the carrier charge; there is no fuel line while the percentage is 0.
    expect(express.handlingFeeInr).toBe(165100);
    expect(express.fuelSurcharge).toBeUndefined();
    expect(express.totalBeforeTaxesInr).toBe(1651000 + 165100);
  });

  it('uses whole rupees for every amount, so a total is exactly the sum of its lines', () => {
    const e = estimateShipment(parcel({ actualWeightKg: 1, dimensionsCm: undefined }), { ...dev, datasets: [{ ...DHL_EXPRESS_2026_BENCHMARK, id: 'paise', rates: { JP: { byWeightKg: { 0.5: 1234567, 1: 1234567 } } }, fuelSurcharge: { pct: 7, asOf: '2026-11-09', source: 'test' } }] }).services[0]!;
    for (const v of [e.carrierAmountInr, e.handlingFeeInr, e.fuelSurcharge?.amountInr, e.totalBeforeTaxesInr]) expect((v ?? 0) % 100, `${v}`).toBe(0);
    expect(e.totalBeforeTaxesInr).toBe(e.carrierAmountInr! + e.handlingFeeInr! + e.fuelSurcharge!.amountInr);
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
    expect(s.totalBeforeTaxesInr).toBe(997500 + 99800 + 199500);
    expect(s.included).toContain('fuelSurcharge');
  });
  it('is absent (and says so) when no percentage is on file', () => {
    const none: RateDataset = { ...DHL_EXPRESS_2026_BENCHMARK, id: 'nofuel', fuelSurcharge: undefined };
    const s = estimateShipment(parcel({ actualWeightKg: 2, dimensionsCm: undefined }), { ...dev, datasets: [none] }).services[0]!;
    expect(s.fuelSurcharge).toBeUndefined();
    expect(s.totalBeforeTaxesInr).toBe(997500 + 99800);
  });
  it('hides the line when the percentage is 0 or missing, instead of showing "0%"', () => {
    expect(DHL_EXPRESS_2026_BENCHMARK.fuelSurcharge).toBeUndefined(); // the shipped 0% placeholder is dropped when the card loads
    const zero: RateDataset = { ...DHL_EXPRESS_2026_BENCHMARK, id: 'zero', fuelSurcharge: { pct: 0, asOf: '2026-11-09', source: 'test' } };
    const s = estimateShipment(parcel({ actualWeightKg: 2, dimensionsCm: undefined }), { ...dev, datasets: [zero] }).services[0]!;
    expect(s.fuelSurcharge).toBeUndefined();
    expect(s.included).not.toContain('fuelSurcharge');
    expect(s.totalBeforeTaxesInr).toBe(997500 + 99800);
  });
  it('applies to both ends of a range', () => {
    const sparse: RateDataset = { ...withFuel, rates: { JP: { byWeightKg: { 5: 1582800, 10: 2264800 } } } };
    const s = estimateShipment(parcel({ actualWeightKg: 5.5, dimensionsCm: undefined }), { ...dev, datasets: [sparse] }).services[0]!;
    expect(s.fuelSurcharge).toMatchObject({ amountInr: 316600, amountMaxInr: 453000 });
  });
});

describe('contracted rates first, public benchmark as the fallback', () => {
  const ems: CarrierConfig = { code: 'INDIA_POST', name: 'India Post', serviceType: 'EXPRESS', enabled: true, serviceLevels: [{ code: 'EMS', name: 'EMS' }], volumetricDivisor: 5000, rateCard: [{ zone: 'JP', countries: ['JP'], steps: [{ upToKg: 2, amountInr: 336182 }], estimatedDays: { min: 4, max: 9 } }] };
  const two = parcel({ actualWeightKg: 2, dimensionsCm: { lengthCm: 30, widthCm: 20, heightCm: 15 }, service: 'EXPRESS' });
  it('2 kg to Japan shows the contracted rate when one exists', () => {
    const s = estimateShipment(two, { ...prod, carriers: [ems] }).services[0]!;
    expect(s).toMatchObject({ estimateType: 'configured_estimate', carrierName: 'India Post', carrierAmountInr: 336200 });
  });
  it('falls back to the public benchmark when the contracted card has no row for the destination or weight', () => {
    const dhlOn: CarrierConfig = { code: 'DHL', name: 'DHL Express', enabled: true, serviceLevels: [], volumetricDivisor: 5000, rateCard: [] }; // the benchmark is DHL's, so DHL must be switched on
    expect(estimateShipment({ ...two, destinationCountry: 'US' }, { ...dev, carriers: [ems, dhlOn] }).services[0]!.estimateType).toBe('published_tariff_benchmark');
    expect(estimateShipment({ ...two, actualWeightKg: 5 }, { ...dev, carriers: [ems, dhlOn] }).services[0]!.estimateType).toBe('published_tariff_benchmark');
  });
  it('shows the same transit window as the public pages, whichever rate source priced it', () => {
    const contracted = estimateShipment(two, { ...prod, carriers: [ems] }).services[0]!;
    const benchmark = estimateShipment(two, dev).services[0]!;
    expect(contracted.transit).toEqual(TRANSIT_ESTIMATES.EXPRESS);
    expect(benchmark.transit).toEqual(TRANSIT_ESTIMATES.EXPRESS);
    expect(TRANSIT_ESTIMATES).toMatchObject({ EXPRESS: { min: 3, max: 7, unit: 'businessDays' }, ECONOMY: { min: 5, max: 10, unit: 'businessDays' } });
  });
});

describe('all-in total', () => {
  const rules = { forwardingFeeInr: 29900, personalShoppingFeePct: 7, minimumServiceFeeInr: 29900 };
  const ship = estimateShipment(parcel({ actualWeightKg: 2, dimensionsCm: undefined }), dev).services[0]!; // total 1,097,300
  it('own purchases: adds the forwarding fee per shipment', () => {
    expect(serviceFeeInr('OWN_PURCHASES', rules)).toBe(29900);
    expect(allInTotal(ship, 'OWN_PURCHASES', rules)).toMatchObject({ serviceFeeInr: 29900, totalInr: ship.totalBeforeTaxesInr! + 29900 });
  });
  it('personal shopper: 7% of product value, never below the minimum', () => {
    expect(serviceFeeInr('PERSONAL_SHOPPER', rules, 1000000)).toBe(70000); // ₹10,000 → ₹700
    expect(serviceFeeInr('PERSONAL_SHOPPER', rules, 200000)).toBe(29900); // ₹2,000 → 7% = ₹140 → minimum ₹299
    expect(serviceFeeInr('PERSONAL_SHOPPER', rules, 427100)).toBe(29900); // 7% = ₹298.97 → ₹299
    // Personal Shopper items are shipped from the locker, so the forwarding fee is added on top of the shopper fee.
    expect(allInTotal(ship, 'PERSONAL_SHOPPER', rules, 1000000)).toMatchObject({ serviceFeeInr: 70000, forwardingFeeInr: 29900, totalInr: ship.totalBeforeTaxesInr! + 70000 + 29900 });
  });
  it('personal shopper without a product value has no fee and no all-in total (never guessed)', () => {
    const r = allInTotal(ship, 'PERSONAL_SHOPPER', rules);
    expect(r.serviceFeeInr).toBeUndefined();
    expect(r.forwardingFeeInr).toBe(29900);
    expect(r.totalInr).toBeUndefined();
  });
  it('adds the fee to both ends of a range, and gives no total when the shipping has no price', () => {
    const sparse: RateDataset = { ...DHL_EXPRESS_2026_BENCHMARK, id: 'sparse', rates: { JP: { byWeightKg: { 5: 1582800, 10: 2264800 } } } };
    const range = estimateShipment(parcel({ actualWeightKg: 5.5, dimensionsCm: undefined }), { ...dev, datasets: [sparse] }).services[0]!;
    const r = allInTotal(range, 'OWN_PURCHASES', rules);
    expect(r.totalInr).toBe(range.totalBeforeTaxesInr! + 29900);
    expect(r.totalMaxInr).toBe(range.totalBeforeTaxesMaxInr! + 29900);
    const none = estimateShipment(parcel({ service: 'ECONOMY' }), prod).services[0]!;
    expect(allInTotal(none, 'OWN_PURCHASES', rules).totalInr).toBeUndefined();
  });
  it('adds GST (CGST + SGST) on the whole total: shipping charge and our fees', () => {
    const withGst = { ...rules, feeGstPct: 18 };
    const r = allInTotal(ship, 'OWN_PURCHASES', withGst);
    const base = ship.totalBeforeTaxesInr! + 29900;
    expect(r.gstPct).toBe(18);
    expect(r.gstInr).toBe(feeGstInr(base, 18));
    expect(r.gstInr).toBe(Math.round((base * 0.18) / 100) * 100);
    expect(r.totalInr).toBe(base + r.gstInr!);
    // Personal Shopper: GST on the shipping charge + shopper fee + forwarding fee.
    const ps = allInTotal(ship, 'PERSONAL_SHOPPER', withGst, 1000000);
    expect(ps.gstInr).toBe(feeGstInr(ship.totalBeforeTaxesInr! + 70000 + 29900, 18));
  });
  it('shows no GST line when no rate is set', () => {
    const r = allInTotal(ship, 'OWN_PURCHASES', { ...rules, feeGstPct: 0 });
    expect(r.gstInr).toBeUndefined();
    expect(r.totalInr).toBe(ship.totalBeforeTaxesInr! + 29900);
    expect(feeGstInr(100000, undefined)).toBe(0);
  });
});

describe('the shipped FedEx and India Post data', () => {
  // The default setup: FedEx and India Post switched on, DHL and UPS off (a provider that is off is not used, so DHL's shipped card stays out of the way).
  const on = (code: string, name: string): CarrierConfig => ({ code, name, enabled: true, serviceLevels: [], volumetricDivisor: 5000, rateCard: [] });
  const carriers = [on('FEDEX', 'FedEx'), on('INDIA_POST', 'India Post')];
  const real: EstimateContext = { stage: 'dev', handlingFee: HANDLING, carriers, today: new Date('2026-12-01T10:00:00Z') }; // on a date inside the FedEx and India Post cards' validity
  const LAUNCH = ['AE', 'AU', 'BE', 'BH', 'CA', 'CH', 'DE', 'ES', 'FR', 'GB', 'HK', 'IE', 'IT', 'JP', 'KR', 'KW', 'LU', 'MT', 'MY', 'NL', 'NZ', 'OM', 'PL', 'QA', 'SA', 'SE', 'SG', 'US'];
  const one = (o: Partial<ShipmentEstimateInput>, ctx = real) => estimateShipment(parcel({ dimensionsCm: undefined, ...o }), ctx).services[0]!;

  it('Express uses the contracted FedEx rate (zone H for Japan) when DHL is switched off', () => {
    const s = one({ actualWeightKg: 2 });
    expect(s).toMatchObject({ estimateType: 'verified_quote', carrierName: 'FedEx', serviceName: 'International Priority', carrierAmountInr: 474500, handlingFeeInr: 47500, totalBeforeTaxesInr: 522000, chargeableWeightConfirmed: true });
    expect(s.fuelSurcharge).toBeUndefined(); // fuel is included in the rate, so there is no separate line
    expect(s).toMatchObject({ fuelIncluded: true, validUntil: '2026-12-31' });
    expect(s.included).toContain('fuelIncluded');
  });
  it('every one of the 28 destinations has a FedEx price at every 0.5 kg step up to 30 kg', () => {
    for (const c of LAUNCH) for (let kg = 0.5; kg <= 30; kg += 0.5) {
      const s = one({ destinationCountry: c, actualWeightKg: kg });
      expect(s.carrierName, `${c} ${kg}`).toBe('FedEx');
      expect(s.estimateType, `${c} ${kg}`).toBe('verified_quote');
    }
  });
  it('FedEx prices only rise with weight in every zone, and a bulky box is billed at its chargeable weight', () => {
    for (const c of LAUNCH) {
      let prev = 0;
      for (let kg = 0.5; kg <= 30; kg += 0.5) { const v = one({ destinationCountry: c, actualWeightKg: kg }).carrierAmountInr!; expect(v, `${c} ${kg}`).toBeGreaterThanOrEqual(prev); prev = v; }
    }
    const bulky = estimateShipment(parcel({ actualWeightKg: 3, dimensionsCm: { lengthCm: 40, widthCm: 30, heightCm: 20 }, service: 'EXPRESS' }), real).services[0]!;
    expect(bulky.chargeableWeightKg).toBe(5); // 4.8 kg volumetric, rounded up to 5
  });
  it('Economy uses the India Post parcel card (official tariff incl. GST, no buffer) from 1 kg, billed in whole kilos', () => {
    const us = one({ destinationCountry: 'US', actualWeightKg: 7.3, service: 'ECONOMY' });
    expect(us).toMatchObject({ estimateType: 'verified_quote', carrierName: 'India Post', serviceName: 'RootsLocker Economy', chargeableWeightKg: 8, carrierAmountInr: 752800 });
    expect(one({ destinationCountry: 'JP', actualWeightKg: 5, service: 'ECONOMY' }).carrierAmountInr).toBe(319800); // 2,710 + 18% GST (the India Post calculator's 5 kg price)
    expect(one({ destinationCountry: 'JP', actualWeightKg: 0.4, service: 'ECONOMY' }).carrierAmountInr).toBe(140400); // 1 kg minimum
    expect(one({ destinationCountry: 'NZ', actualWeightKg: 20, service: 'ECONOMY' }).carrierAmountInr).toBe(1951100);
  });
  it('above 20 kg India Post has no rate: quote required', () => {
    expect(one({ destinationCountry: 'US', actualWeightKg: 21, service: 'ECONOMY' }).estimateType).toBe('quote_required');
  });
  it('"from" Economy prices exist for every destination, starting at 1 kg (Japan included)', () => {
    for (const c of LAUNCH) expect(fromPrice('ECONOMY', c, real), c).toMatchObject({ weightKg: 1 });
    expect(fromPrice('ECONOMY', 'JP', real)).toEqual({ carrierAmountInr: 140400, weightKg: 1, carrierCode: 'INDIA_POST' });
    expect(fromPrice('ECONOMY', 'AE', real)).toEqual({ carrierAmountInr: 95600, weightKg: 1, carrierCode: 'INDIA_POST' });
  });
  it('FedEx and the India Post card are both validated, so production uses them', () => {
    const prodReal: EstimateContext = { stage: 'production', handlingFee: HANDLING, carriers, today: new Date('2026-12-01T10:00:00Z') };
    expect(one({ actualWeightKg: 5 }, prodReal)).toMatchObject({ estimateType: 'verified_quote', carrierName: 'FedEx' });
    expect(one({ actualWeightKg: 5, service: 'ECONOMY' }, prodReal)).toMatchObject({ estimateType: 'verified_quote', carrierName: 'India Post', serviceName: 'RootsLocker Economy' });
  });
  it('FedEx stops after 31 December 2026; India Post runs to 15 January 2027 (expired rates are never quoted)', () => {
    const jan2: EstimateContext = { ...real, today: new Date('2027-01-02T10:00:00Z') };
    expect(one({ actualWeightKg: 5 }, jan2).estimateType).toBe('quote_required');
    expect(one({ actualWeightKg: 5, service: 'ECONOMY' }, jan2).estimateType).toBe('verified_quote');
    expect(one({ actualWeightKg: 5, service: 'ECONOMY' }, { ...real, today: new Date('2027-01-15T20:00:00Z') }).estimateType).toBe('verified_quote');
    expect(one({ actualWeightKg: 5, service: 'ECONOMY' }, { ...real, today: new Date('2027-01-16T10:00:00Z') }).estimateType).toBe('quote_required');
  });
  it('above 20 kg the quote card names the offer as the price cards do ("RootsLocker Economy")', () => {
    const s = one({ destinationCountry: 'GB', actualWeightKg: 20.5, service: 'ECONOMY' });
    expect(s).toMatchObject({ estimateType: 'quote_required', quoteRequiredReason: 'WEIGHT_NOT_COVERED', displayName: 'RootsLocker Economy', carrierCode: 'INDIA_POST' });
    expect(estimateLabel(s)).toBe('RootsLocker Economy');
  });
});

describe('provider switches (Admin → Carriers)', () => {
  const on = (code: string, enabled: boolean): CarrierConfig => ({ code, name: code, enabled, serviceLevels: [], volumetricDivisor: 5000, rateCard: [] });
  const ctx = { stage: 'dev', handlingFee: { pct: 0, minInr: 0 }, today: new Date('2026-12-01T10:00:00Z') } as const;
  const jp = (service: 'ECONOMY' | 'EXPRESS') => ({ destinationCountry: 'JP', actualWeightKg: 5, contents: 'GENERAL', service }) as const;
  it('a switched-off provider is not used, even for its built-in rate card; switching it on restores it', () => {
    expect(estimateShipment(jp('EXPRESS'), { ...ctx, carriers: [on('FEDEX', true), on('INDIA_POST', true)] }).services[0]!.carrierName).toBe('FedEx');
    expect(estimateShipment(jp('EXPRESS'), { ...ctx, carriers: [on('FEDEX', false), on('INDIA_POST', true)] }).services[0]!.estimateType).toBe('quote_required');
    expect(estimateShipment(jp('ECONOMY'), { ...ctx, carriers: [on('FEDEX', false), on('INDIA_POST', true)] }).services[0]!.carrierName).toBe('India Post');
    expect(estimateShipment(jp('ECONOMY'), { ...ctx, carriers: [on('INDIA_POST', false)] }).services[0]!.estimateType).toBe('quote_required');
  });
});

describe('what Compare shows', () => {
  const on = (code: string, enabled: boolean): CarrierConfig => ({ code, name: code, enabled, serviceLevels: [], volumetricDivisor: 5000, rateCard: [] });
  const ctx = { stage: 'dev', handlingFee: { pct: 0, minInr: 0 }, today: new Date('2026-12-01T10:00:00Z') } as const;
  const jp = (service: 'COMPARE') => ({ destinationCountry: 'JP', actualWeightKg: 5, contents: 'GENERAL', service }) as const;
  it('leaves out a service no switched-on provider offers (no empty Express card with only India Post on)', () => {
    const only = estimateShipment(jp('COMPARE'), { ...ctx, carriers: [on('INDIA_POST', true), on('FEDEX', false), on('DHL', false)] }).services;
    expect(only.map((s) => s.serviceType)).toEqual(['ECONOMY']);
    const both = estimateShipment(jp('COMPARE'), { ...ctx, carriers: [on('INDIA_POST', true), on('FEDEX', true)] }).services;
    expect(both.map((s) => s.serviceType)).toEqual(['ECONOMY', 'EXPRESS']);
  });
  it('shows the transit window from the rate card, not a site-wide constant', () => {
    const s = estimateShipment({ ...jp('COMPARE'), service: 'ECONOMY' }, { ...ctx, carriers: [on('INDIA_POST', true)] }).services[0]!;
    expect(s.transit).toMatchObject({ min: 5, max: 10, unit: 'businessDays', mayBeLonger: true });
  });
});

describe('per-carrier forwarding & consolidation fee', () => {
  const rules = { forwardingFeeInr: 49900, personalShoppingFeePct: 7, minimumServiceFeeInr: 29900, forwardingFeeByCarrier: { INDIA_POST: 29900 } };
  const est = { estimateType: 'verified_quote' as const, totalBeforeTaxesInr: 300000, totalBeforeTaxesMaxInr: undefined };
  it('the all-in total uses the carrier\'s own fee, and the platform default for any other carrier', () => {
    expect(allInTotal({ ...est, carrierCode: 'INDIA_POST' }, 'OWN_PURCHASES', rules).serviceFeeInr).toBe(29900);
    expect(allInTotal({ ...est, carrierCode: 'FEDEX' }, 'OWN_PURCHASES', rules).serviceFeeInr).toBe(49900);
    expect(allInTotal({ ...est }, 'OWN_PURCHASES', rules).serviceFeeInr).toBe(49900);
    expect(allInTotal({ ...est, carrierCode: 'INDIA_POST' }, 'PERSONAL_SHOPPER', rules, 200000).forwardingFeeInr).toBe(29900);
  });
  it('a quotation charges the fee of the carrier chosen for the shipment', async () => {
    const { calculateQuotation } = await import('../pricing');
    const { DEFAULT_CONFIG } = await import('../config');
    const config = { ...DEFAULT_CONFIG, packagingFeeInr: 49900, carriers: [{ ...DEFAULT_CONFIG.carriers.find((c) => c.code === 'INDIA_POST')!, forwardingFeeInr: 29900 }, ...DEFAULT_CONFIG.carriers.filter((c) => c.code !== 'INDIA_POST')] };
    const fee = (carrierCode?: string) => calculateQuotation({ applyPackagingFee: true, carrierCode }, { config }).lines.find((l) => l.label === 'Forwarding & consolidation')!.amount;
    expect(fee('INDIA_POST')).toBe(29900);
    expect(fee('DHL')).toBe(49900); // no fee of its own: the platform default
    expect(fee()).toBe(49900);
  });
  it('estimates carry the carrier code, display name and the rate card\'s own "not included" lines', () => {
    const on = (code: string): CarrierConfig => ({ code, name: code, enabled: true, serviceLevels: [], volumetricDivisor: 5000, rateCard: [] });
    const s = estimateShipment({ destinationCountry: 'JP', actualWeightKg: 5, contents: 'GENERAL', service: 'ECONOMY' }, { stage: 'dev', handlingFee: { pct: 0, minInr: 0 }, today: new Date('2026-12-01T10:00:00Z'), carriers: [on('INDIA_POST')] }).services[0]!;
    expect(s).toMatchObject({ carrierCode: 'INDIA_POST', displayName: 'RootsLocker Economy' });
    expect(s.excludedText).toContain('Customs duties and destination taxes');
    expect(s.excludedText).toEqual(RATE_DATASETS.find((d) => d.carrierCode === 'INDIA_POST')!.excludes); // exactly what the rate card says
  });
});

describe('per-carrier shipping handling fee (India Post 12.5%)', () => {
  const zone = { zone: 'JP', countries: ['JP'], estimatedDays: { min: 5, max: 10 }, steps: [{ fromKg: 1, upToKg: 1, amountInr: 140400 }, { upToKg: 5, amountInr: 319800 }] };
  const india: CarrierConfig = { code: 'INDIA_POST', name: 'India Post', enabled: true, serviceType: 'ECONOMY', shippingHandlingFeePct: 12.5, weightStepKg: 1, serviceLevels: [{ code: 'ECONOMY', name: 'RootsLocker Economy' }], volumetricDivisor: 5000, rateCard: [zone] };
  const fedex: CarrierConfig = { code: 'FEDEX', name: 'FedEx', enabled: true, serviceLevels: [{ code: 'IP', name: 'International Priority' }], volumetricDivisor: 5000, rateCard: [] };
  const today = new Date('2026-12-01T10:00:00Z');

  it('the calculator uses the carrier\'s own % (platform minimum still applies)', () => {
    const ctx: EstimateContext = { stage: 'production', handlingFee: HANDLING, carriers: [india], today };
    const jp5 = estimateShipment({ destinationCountry: 'JP', actualWeightKg: 5, contents: 'GENERAL', service: 'ECONOMY' }, ctx).services[0]!;
    expect(jp5).toMatchObject({ carrierAmountInr: 319800, handlingFeeInr: 40000, totalBeforeTaxesInr: 359800 }); // 12.5% of 3,198 = 399.75 → ₹400
    const jp1 = estimateShipment({ destinationCountry: 'JP', actualWeightKg: 1, contents: 'GENERAL', service: 'ECONOMY' }, ctx).services[0]!;
    expect(jp1).toMatchObject({ carrierAmountInr: 140400, handlingFeeInr: 35000 }); // 12.5% = ₹176 < ₹350 minimum
  });

  it('a carrier without its own % uses the platform %', () => {
    expect(shippingHandlingFor({ shippingHandlingFeePct: 10, shippingHandlingFeeMinInr: 35000, carriers: [india, fedex] }, 'FEDEX')).toEqual({ pct: 10, minInr: 35000 });
    expect(shippingHandlingFor({ shippingHandlingFeePct: 10, shippingHandlingFeeMinInr: 35000, carriers: [india, fedex] }, 'INDIA_POST')).toEqual({ pct: 12.5, minInr: 35000 });
  });

  it('locker / product shipping estimates include the handling fee when a rule is given', () => {
    const [o] = estimateInternationalShipping({ weightGrams: 5000, country: 'JP' }, [india], HANDLING);
    expect(o).toMatchObject({ amountInr: 319800, handlingFeeInr: 40000, shippingChargeInr: 359800, estimatedDays: { min: 5, max: 10 } });
    expect(estimateInternationalShipping({ weightGrams: 5000, country: 'JP' }, [india])[0]!.shippingChargeInr).toBeUndefined();
  });

  it('quotations use the shipment carrier\'s %', () => {
    const config = { personalShoppingFeePct: 7, minimumServiceFeeInr: 0, handlingFeeInr: 0, packagingFeeInr: 49900, repackFeeInr: 0, shippingHandlingFeePct: 10, shippingHandlingFeeMinInr: 35000, carriers: [india] };
    const q = calculateQuotation({ internationalShippingInr: 319800, applyShippingHandlingFee: true, carrierCode: 'INDIA_POST' }, { config });
    expect(q.lines.find((l) => l.code === 'HANDLING')!.amount).toBe(39975);
  });

  it('customer text names one % when every switched-on carrier shares it, else each carrier\'s', () => {
    expect(shippingHandlingPctText({ shippingHandlingFeePct: 10, carriers: [india, { ...fedex, enabled: false }] })).toBe('12.5%');
    expect(shippingHandlingPctText({ shippingHandlingFeePct: 10, carriers: [india, fedex] })).toBe('12.5% India Post, 10% FedEx');
  });
});

describe('GST in the all-in total follows Admin → GST on', () => {
  // Japan 5 kg on India Post: carrier ₹3,198 + 12.5% handling ₹400 = ₹3,598; own purchases: forwarding fee ₹499.
  const est = { estimateType: 'verified_quote' as const, totalBeforeTaxesInr: 359800, handlingFeeInr: 40000, carrierCode: 'INDIA_POST' };
  const rules = { forwardingFeeInr: 49900, personalShoppingFeePct: 7, minimumServiceFeeInr: 29900, feeGstPct: 18 };
  it('service + carrier charges (the default): GST on everything', () => {
    expect(allInTotal(est, 'OWN_PURCHASES', rules)).toMatchObject({ gstInr: 73700, gstScope: 'all', totalInr: 483400 }); // 18% of 4,097 = 737.46
  });
  it('service charges only: GST on handling and our fees, not on the carrier charge', () => {
    expect(allInTotal(est, 'OWN_PURCHASES', { ...rules, gstOn: { serviceCharges: true, carrierCharges: false } })).toMatchObject({ gstInr: 16200, gstScope: 'serviceOnly', totalInr: 425900 }); // 18% of (400 + 499) = 161.82
  });
  it('carrier charges only', () => {
    expect(allInTotal(est, 'OWN_PURCHASES', { ...rules, gstOn: { serviceCharges: false, carrierCharges: true } })).toMatchObject({ gstInr: 57600, gstScope: 'carrierOnly' }); // 18% of 3,198 = 575.64
  });
  it('neither: no GST line at all', () => {
    const r = allInTotal(est, 'OWN_PURCHASES', { ...rules, gstOn: { serviceCharges: false, carrierCharges: false } });
    expect(r.gstInr).toBeUndefined();
    expect(r.gstPct).toBeUndefined();
    expect(r.totalInr).toBe(359800 + 49900);
  });
});
