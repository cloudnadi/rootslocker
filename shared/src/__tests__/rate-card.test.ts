import { describe, expect, it } from 'vitest';
import rateCardJson from '../data/rate-card.json';
import { estimateShipment } from '../shipping-estimates';
import { RATE_DATASETS } from '../shipping-rates';
import { datasetsFromRateCard, mergeRateRows, missingWeights, parseRateCsv, validateRateCard, type RateCardFile, type RateCardRow } from '../rate-card';

const card = rateCardJson as unknown as RateCardFile;
const row = (destination: string, weight_kg: number, amount_inr_paise: number, extra: Partial<RateCardRow> = {}): RateCardRow => ({
  carrier: 'DHL', service: 'Express Worldwide', destination, weight_kg, amount_inr_paise, source: 'test', checked_on: '2026-11-01', ...extra,
});
// These tests are about the DHL rows; the Economy services have their own tests below.
const withRows = (rates: RateCardRow[]): RateCardFile => ({ ...card, services: card.services.filter((s) => s.carrier === 'DHL'), rates });
const codes = (f: RateCardFile, o = {}) => validateRateCard(f, o).map((i) => i.code);

describe('rate card validation', () => {
  it('finds the missing 0.5 kg steps between the lightest and heaviest weight', () => {
    expect(missingWeights([2, 5], 0.5)).toEqual([2.5, 3, 3.5, 4, 4.5]);
    expect(missingWeights([0.5, 1, 1.5, 2], 0.5)).toEqual([]);
    expect(missingWeights([1], 0.5)).toEqual([]);
  });

  it('accepts a complete run of steps', () => {
    const rows = Array.from({ length: 6 }, (_, i) => row('JP', 0.5 + i * 0.5, 100000 + i * 5000));
    expect(codes(withRows(rows))).toEqual([]);
  });

  it('fails on a gap between a destination\'s min and max weight', () => {
    const issues = validateRateCard(withRows([row('JP', 2, 100000), row('JP', 3, 110000)]));
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ code: 'GAP', where: 'DHL/Express Worldwide/JP' });
    expect(issues[0]!.message).toContain('2.5');
  });

  it('flags duplicates, off-grid weights, bad amounts, missing sources and dates, and a heavier parcel costing less', () => {
    const found = codes(withRows([row('JP', 1, 100000), row('JP', 1, 100000), row('JP', 1.3, 100000), row('JP', 1.5, 0), row('US', 1, 200000, { source: '' }), row('US', 1.5, 150000, { checked_on: 'yesterday' })]));
    for (const c of ['DUPLICATE', 'OFF_GRID', 'BAD_AMOUNT', 'MISSING_SOURCE', 'BAD_DATE', 'NOT_INCREASING']) expect(found).toContain(c);
  });

  it('rows for a service that is not listed are rejected', () => {
    expect(codes(withRows([row('JP', 1, 1000, { service: 'Mystery' })]))).toContain('UNKNOWN_SERVICE');
  });

  it('the launch check wants every 0.5 kg step from 0.5 to 30 kg for each launch destination', () => {
    const complete = ['JP', 'US', 'GB', 'CA', 'AU', 'AE'].flatMap((d) => Array.from({ length: 60 }, (_, i) => row(d, 0.5 + i * 0.5, 100000 + i * 1000)));
    const launch = { require: { destinations: ['JP', 'US', 'GB', 'CA', 'AU', 'AE'], fromKg: 0.5, toKg: 30 } };
    expect(validateRateCard(withRows(complete), launch)).toEqual([]);
    const short = validateRateCard(withRows(complete.filter((r) => !(r.destination === 'AU' && r.weight_kg === 17))), launch);
    // The hole is both a gap inside AU's run and a hole in the launch range.
    expect(short.map((i) => i.code).sort()).toEqual(['COVERAGE', 'GAP']);
    expect(short.every((i) => i.where === 'DHL/Express Worldwide/AU')).toBe(true);
    expect(codes(withRows(complete.filter((r) => r.destination !== 'CA')), launch)).toContain('COVERAGE');
    // Only DHL Express is in the card: with Economy required, the missing service is reported too.
    const needsEconomy = validateRateCard(withRows(complete), { require: { ...launch.require, serviceTypes: ['ECONOMY', 'EXPRESS'] } });
    expect(needsEconomy.map((i) => i.where)).toEqual(['ECONOMY']);
  });
});

describe('the shipped rate card', () => {
  it('has a source and a checked_on date on every row, on the 0.5 kg grid, and prices that rise with weight', () => {
    const issues = validateRateCard(card).filter((i) => i.code !== 'GAP');
    expect(issues).toEqual([]);
  });
  it('becomes the calculator\'s DHL dataset (rows by destination and weight)', () => {
    const [dhl] = datasetsFromRateCard(card);
    const jp = dhl!.rates.JP!.byWeightKg;
    // The published anchor weights are untouched; every other 0.5 kg step from 0.5 to 30 kg is filled.
    expect([jp[2], jp[5], jp[10]]).toEqual([997500, 1582800, 2264800]);
    expect(Object.keys(jp)).toHaveLength(60);
    expect(jp[5.5]).toBeGreaterThan(jp[5]!);
    expect(jp[5.5]).toBeLessThan(jp[6]!);
    expect(dhl!.lastUpdated).toBe('2026-11-09');
  });
});

describe('CSV import', () => {
  const meta = { carrier: 'DHL', service: 'Express Worldwide', source: 'DHL guide 2026', checkedOn: '2026-11-02' };
  it('converts rupees to paise and stamps source and checked_on', () => {
    const rows = parseRateCsv('destination,weight_kg,amount_inr\nJP,0.5,"1,250.50"\nJP,1,1850\n# comment\nus,0.5,₹900', meta);
    expect(rows).toEqual([
      row('JP', 0.5, 125050, { source: 'DHL guide 2026', checked_on: '2026-11-02' }),
      row('JP', 1, 185000, { source: 'DHL guide 2026', checked_on: '2026-11-02' }),
      row('US', 0.5, 90000, { source: 'DHL guide 2026', checked_on: '2026-11-02' }),
    ]);
  });
  it('names the line of a bad row, and the missing column', () => {
    expect(() => parseRateCsv('destination,weight_kg,amount_inr\nJapan,1,100', meta)).toThrow(/Line 2/);
    expect(() => parseRateCsv('destination,weight_kg,amount_inr\nJP,0,100', meta)).toThrow(/weight_kg/);
    expect(() => parseRateCsv('destination,weight_kg\nJP,1', meta)).toThrow(/amount_inr/);
  });
  it('merges by carrier, service, destination and weight (or replaces the whole service)', () => {
    const base = withRows([row('JP', 2, 1), row('JP', 5, 2)]);
    expect(mergeRateRows(base, [row('JP', 2, 9)]).rates.map((r) => [r.weight_kg, r.amount_inr_paise])).toEqual([[2, 9], [5, 2]]);
    expect(mergeRateRows(base, [row('US', 1, 7)], { replaceService: true }).rates.map((r) => r.destination)).toEqual(['US']);
  });
});

describe('the FedEx and India Post cards imported from the owner\'s spreadsheets', () => {
  const service = (carrier: string, name: string) => card.services.find((s) => s.carrier === carrier && s.service === name)!;
  const rows = (carrier: string, name: string) => card.rates.filter((r) => r.carrier === carrier && r.service === name);
  const LAUNCH = ['AE', 'AU', 'BE', 'BH', 'CA', 'CH', 'DE', 'ES', 'FR', 'GB', 'HK', 'IE', 'IT', 'JP', 'KR', 'KW', 'LU', 'MT', 'MY', 'NL', 'NZ', 'OM', 'PL', 'QA', 'SA', 'SE', 'SG', 'US'];

  it('FedEx International Priority: a contracted Express rate for all 28 destinations, 0.5 to 30 kg, valid 11 Nov to 31 Dec 2026, fuel included', () => {
    const s = service('FEDEX', 'International Priority');
    expect(s).toMatchObject({ service_type: 'EXPRESS', kind: 'VERIFIED_RATE', volumetric: { divisor: 5000, round_up_to_kg: 0.5 }, validation: { status: 'VALIDATED' }, fuel_included: true, valid_from: '2026-11-11', valid_until: '2026-12-31' });
    expect(Object.keys(s.zones!).sort()).toEqual(LAUNCH);
    expect(s.zones).toMatchObject({ AE: 'A', GB: 'F', DE: 'F', JP: 'H', CA: 'L', US: 'G', AU: 'E' });
    const r = rows('FEDEX', 'International Priority');
    expect(r).toHaveLength(28 * 60);
    expect(r.find((x) => x.destination === 'JP' && x.weight_kg === 2)!.amount_inr_paise).toBe(474500); // zone H, 2 kg
    expect(r.find((x) => x.destination === 'AE' && x.weight_kg === 0.5)!.amount_inr_paise).toBe(244500); // zone A, 0.5 kg
  });

  it('India Post International Parcel: the verified 5, 10 and 20 kg prices for all 28 destinations, and a straight line between them', () => {
    const s = service('INDIA_POST', 'International Parcel');
    expect(s).toMatchObject({ service_type: 'ECONOMY', volumetric: { divisor: 5000, round_up_to_kg: 1, verified: true }, validation: { status: 'VALIDATED' } });
    const r = rows('INDIA_POST', 'International Parcel');
    expect(r).toHaveLength(28 * 16);
    const at = (d: string, kg: number) => r.find((x) => x.destination === d && x.weight_kg === kg)!;
    for (const [d, p5, p10, p20] of [['JP', 3198, 5440, 9924], ['NZ', 5705, 10307, 19511], ['AE', 1900, 3080, 5440], ['US', 5050, 9180, 17440]] as const) {
      expect([at(d, 5).amount_inr_paise, at(d, 10).amount_inr_paise, at(d, 20).amount_inr_paise]).toEqual([p5 * 100, p10 * 100, p20 * 100]);
      expect(at(d, 5).source).toMatch(/screenshot-verified/);
      expect(at(d, 6).source).toMatch(/^DERIVED/);
    }
    expect(at('US', 8).amount_inr_paise).toBe(752800); // 5,050 + 3 × 826
    expect(rows('INDIA_POST', 'International Parcel').every((x) => x.weight_kg >= 5 && x.weight_kg <= 20 && Number.isInteger(x.weight_kg))).toBe(true);
  });

  it('keeps the real India Post EMS quote for 2 kg to Japan, and no longer carries the old approximate Air Parcel rows', () => {
    expect(rows('INDIA_POST', 'EMS').map((x) => [x.destination, x.weight_kg, x.amount_inr_paise])).toEqual([['JP', 2, 336182]]);
    expect(card.services.some((x) => x.service === 'International Air Parcel')).toBe(false);
  });

  it('passes validation; whole-kilo India Post rows are not reported as gaps', () => {
    expect(validateRateCard(card)).toEqual([]);
  });
});

describe('BUG-007: a heavier parcel never costs less within one carrier service', () => {
  it('holds for every destination of every service in the committed rate card', () => {
    const decreases: string[] = [];
    let series = 0;
    for (const s of card.services) {
      const dests = new Set(card.rates.filter((r) => r.carrier === s.carrier && r.service === s.service).map((r) => r.destination));
      for (const dest of dests) {
        series++;
        const rows = card.rates
          .filter((r) => r.carrier === s.carrier && r.service === s.service && r.destination === dest && typeof r.amount_inr_paise === 'number')
          .sort((a, b) => a.weight_kg - b.weight_kg);
        for (let i = 1; i < rows.length; i++) {
          if (rows[i]!.amount_inr_paise! < rows[i - 1]!.amount_inr_paise!) decreases.push(`${s.carrier} ${s.service} ${dest}: ${rows[i - 1]!.weight_kg} kg > ${rows[i]!.weight_kg} kg`);
        }
      }
    }
    expect(series).toBeGreaterThan(50); // the guard is looking at the data, not at an empty list
    expect(decreases).toEqual([]);
  });

  it('holds for the datasets the estimator reads (RATE_DATASETS)', () => {
    const decreases: string[] = [];
    for (const d of RATE_DATASETS) {
      for (const [dest, lane] of Object.entries(d.rates)) {
        const weights = Object.keys(lane!.byWeightKg).map(Number).sort((a, b) => a - b);
        for (let i = 1; i < weights.length; i++) {
          if (lane!.byWeightKg[weights[i]!]! < lane!.byWeightKg[weights[i - 1]!]!) decreases.push(`${d.carrierName} ${d.serviceName} ${dest} at ${weights[i]} kg`);
        }
      }
    }
    expect(RATE_DATASETS.length).toBeGreaterThan(1);
    expect(decreases).toEqual([]);
  });
});

/**
 * What a visitor sees is one price per SERVICE TYPE (Economy / Express), not per carrier service: for each weight the
 * estimator takes the first dataset that has a row (see estimateService). So two carrier services that are each
 * increasing can still make the Economy price drop at the weight where the answering service changes. This guard walks
 * every destination and both service types, on every deployment stage (unvalidated data is only visible on some), and
 * fails the build listing the rows if a heavier parcel is priced below a lighter one.
 */
const STAGES = ['local', 'test', 'dev', 'staging', 'production'] as const;
const DESTINATIONS = [...new Set(RATE_DATASETS.flatMap((d) => Object.keys(d.rates)))].sort();

function priceDrops(stage: string): string[] {
  const ctx = { stage, handlingFee: { pct: 0, minInr: 0 }, carriers: [], today: new Date('2026-11-19T00:00:00Z') };
  const drops: string[] = [];
  for (const country of DESTINATIONS) {
    for (const type of ['ECONOMY', 'EXPRESS'] as const) {
      let prev: { kg: number; paise: number; by: string } | undefined;
      for (let w = 0.5; w <= 30 + 1e-9; w += 0.5) {
        const s = estimateShipment({ destinationCountry: country, actualWeightKg: w, contents: 'GENERAL', service: type }, ctx).services[0]!;
        // Ranges between two rows and "quote required" are not exact prices.
        if (s.carrierAmountInr === undefined || s.estimateType === 'quote_required' || s.estimateType === 'estimated_range') continue;
        const cur = { kg: s.chargeableWeightKg ?? w, paise: s.carrierAmountInr, by: `${s.carrierName} ${s.serviceName}` };
        if (prev && cur.kg > prev.kg && cur.paise < prev.paise) {
          drops.push(`${country} ${type}: ${prev.kg} kg = ${prev.paise} paise (${prev.by}) but ${cur.kg} kg = ${cur.paise} paise (${cur.by})`);
        }
        prev = cur;
      }
    }
  }
  return drops;
}

/**
 * Known violations, waiting for the rate owner (docs/bugfixes/BUG-007.md). They exist only where unvalidated rates are
 * visible; production must have none. Remove an entry when the data is fixed: the test below fails if one goes stale.
 */
const KNOWN_DROPS: Record<string, string[]> = {
  JP_ECONOMY_EMS_2KG_VS_PARCEL_5KG: [
    'JP ECONOMY: 2 kg = 336200 paise (India Post EMS) but 5 kg = 319800 paise (India Post International Parcel)',
  ],
};
const KNOWN = new Set(Object.values(KNOWN_DROPS).flat());

describe('BUG-007: the price a visitor sees never drops as the weight grows', () => {
  it.each(STAGES)('%s: no destination or service type has a heavier parcel priced below a lighter one (apart from the known, documented rows)', (stage) => {
    const unexpected = priceDrops(stage).filter((d) => !KNOWN.has(d));
    expect(unexpected, `Price drops with weight (fix the rate data, do not edit this test):\n${unexpected.join('\n')}`).toEqual([]);
  });

  it('production has no exceptions at all', () => {
    expect(priceDrops('production')).toEqual([]);
  });

  it('the known exception is still real (remove it from KNOWN_DROPS once the rate owner has fixed the data)', () => {
    const seen = new Set(STAGES.flatMap((st) => priceDrops(st)));
    for (const k of KNOWN) expect(seen, `stale exception: ${k}`).toContain(k);
  });
});
