import { describe, expect, it } from 'vitest';
import { COUNTRIES, DESTINATION_COUNTRIES, getCountry } from '../countries';
import { CURRENCIES } from '../currency';
import { DEFAULT_CONFIG } from '../config';

describe('countries', () => {
  it('has unique ISO codes with supported default currencies', () => {
    expect(new Set(COUNTRIES.map((c) => c.code)).size).toBe(COUNTRIES.length);
    for (const c of COUNTRIES) expect(CURRENCIES).toContain(c.defaultCurrency);
  });

  it('never offers India as a destination and privileges no market', () => {
    expect(DESTINATION_COUNTRIES.some((c) => c.code === 'IN')).toBe(false);
    expect(COUNTRIES.every((c) => !('priority' in c))).toBe(true);
    expect(DESTINATION_COUNTRIES.length).toBeGreaterThanOrEqual(20);
  });

  it('default supported countries all exist and cover every region', () => {
    for (const code of DEFAULT_CONFIG.supportedCountries) expect(getCountry(code)).toBeDefined();
    for (const code of ['AE', 'SG', 'JP', 'GB', 'DE', 'US', 'CA', 'AU']) expect(DEFAULT_CONFIG.supportedCountries).toContain(code);
  });

  it('validates postal codes with country patterns', () => {
    expect(new RegExp(getCountry('US')!.postalCodePattern!).test('94105')).toBe(true);
    expect(new RegExp(getCountry('JP')!.postalCodePattern!).test('150-0001')).toBe(true);
    expect(new RegExp(getCountry('DE')!.postalCodePattern!).test('ABC')).toBe(false);
  });
});
