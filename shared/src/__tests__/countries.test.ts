import { describe, expect, it } from 'vitest';
import { COUNTRIES, DESTINATION_COUNTRIES, EU_MEMBER_STATES, countryLabel, getCountry, groupDestinations, isEuMember } from '../countries';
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
    for (const code of ['AE', 'JP', 'GB', 'DE', 'US', 'CA', 'AU']) expect(DEFAULT_CONFIG.supportedCountries).toContain(code);
  });

  it('validates postal codes with country patterns', () => {
    expect(new RegExp(getCountry('US')!.postalCodePattern!).test('94105')).toBe(true);
    expect(new RegExp(getCountry('JP')!.postalCodePattern!).test('150-0001')).toBe(true);
    expect(new RegExp(getCountry('DE')!.postalCodePattern!).test('ABC')).toBe(false);
  });
});

describe('Europe (European Union)', () => {
  it('lists the 27 member states, all known countries', () => {
    expect(EU_MEMBER_STATES).toHaveLength(27);
    expect(new Set(EU_MEMBER_STATES).size).toBe(27);
    for (const code of EU_MEMBER_STATES) expect(getCountry(code), code).toBeDefined();
    expect(isEuMember('de')).toBe(true);
    expect(isEuMember('GB')).toBe(false);
  });

  it('enables every member state by default and groups them under Europe', () => {
    for (const code of EU_MEMBER_STATES) expect(DEFAULT_CONFIG.supportedCountries).toContain(code);
    const { europe, other } = groupDestinations(DEFAULT_CONFIG.supportedCountries);
    expect(europe.map((c) => c.code).sort()).toEqual([...EU_MEMBER_STATES].sort());
    expect(other.some((c) => c.code === 'GB')).toBe(true);
    expect(europe.some((c) => c.code === 'GB')).toBe(false);
  });

  it('launches with exactly Japan, the US, the UK, Canada, Australia, the UAE and the 27 EU countries', () => {
    expect([...DEFAULT_CONFIG.supportedCountries].sort()).toEqual(['AE', 'AU', 'CA', 'GB', 'JP', 'US', ...EU_MEMBER_STATES].sort());
  });

  it('shows names rather than codes', () => {
    expect(countryLabel('DE')).toBe('Germany');
    expect(countryLabel('xx')).toBe('xx');
    expect(countryLabel(undefined)).toBe('');
  });

  it('validates a few member-state postcodes', () => {
    expect(new RegExp(getCountry('PL')!.postalCodePattern!).test('00-950')).toBe(true);
    expect(new RegExp(getCountry('PT')!.postalCodePattern!).test('1000-001')).toBe(true);
    expect(new RegExp(getCountry('AT')!.postalCodePattern!).test('1010')).toBe(true);
  });
});
