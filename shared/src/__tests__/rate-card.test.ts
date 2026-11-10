import { describe, expect, it } from 'vitest';
import rateCardJson from '../data/rate-card.json';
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

describe('Economy (India Post) rates', () => {
  const ems = card.services.find((s) => s.carrier === 'INDIA_POST' && s.service === 'EMS')!;
  const airParcel = card.services.find((s) => s.carrier === 'INDIA_POST' && s.service === 'International Air Parcel')!;
  const rowsOf = (service: string) => card.rates.filter((r) => r.carrier === 'INDIA_POST' && r.service === service);
  it('holds only the figures the owner supplied, each with its own source', () => {
    expect(rowsOf('EMS').map((r) => [r.destination, r.weight_kg, r.amount_inr_paise])).toEqual([['JP', 2, 336182]]);
    expect(rowsOf('International Air Parcel').map((r) => [r.destination, r.weight_kg, r.amount_inr_paise])).toEqual([['US', 1, 178700], ['AU', 1, 178700]]);
    for (const r of [...rowsOf('EMS'), ...rowsOf('International Air Parcel')]) expect(r.source).toMatch(/supplied by the owner/);
  });
  it('is Economy, dated, unvalidated (so hidden in production) and valid from a date', () => {
    for (const s of [ems, airParcel]) {
      expect(s.service_type).toBe('ECONOMY');
      expect(s.validation.status).toBe('UNVALIDATED');
      expect(s.unvalidated_visible_in).not.toContain('production');
      expect(s.valid_from).toBe('2026-11-10');
    }
    expect(ems.kind).toBe('VERIFIED_RATE');
    expect(airParcel.kind).toBe('PUBLIC_BENCHMARK');
  });
  it('passes validation, and the launch check lists what is still missing', () => {
    expect(validateRateCard(card).filter((i) => i.code !== 'GAP')).toEqual([]);
    const launch = validateRateCard(card, { require: { destinations: ['JP', 'US', 'GB', 'CA', 'AU', 'AE'], fromKg: 0.5, toKg: 30 } });
    expect(launch.filter((i) => i.where.startsWith('INDIA_POST/EMS/') || i.where.startsWith('INDIA_POST/International Air Parcel/')).length).toBeGreaterThan(0);
  });
});
