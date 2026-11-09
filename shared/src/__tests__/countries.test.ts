import { describe, expect, it } from 'vitest';
import { COUNTRIES, DESTINATION_COUNTRIES, LAUNCH_DESTINATIONS, EU_MEMBER_STATES, countryLabel, getCountry, groupDestinations, isEuMember } from '../countries';
import { CURRENCIES, approxFromInr, visitorCurrency } from '../currency';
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

  it('sign-up offers only the launch destinations: Japan, US, UK, Canada, Australia, UAE and the 27 EU states', () => {
    const codes = LAUNCH_DESTINATIONS.map((c) => c.code).sort();
    expect(codes).toEqual(['AE', 'AU', 'CA', 'GB', 'JP', 'US', ...EU_MEMBER_STATES].sort());
    for (const code of ['BH', 'HK', 'KW', 'MY', 'NZ', 'OM', 'QA', 'SA', 'SG', 'KR', 'CH', 'IN']) expect(codes).not.toContain(code);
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

describe('visitor currency', () => {
  it('prefers the signed-in customer\'s currency, else infers it from the destination', () => {
    expect(visitorCurrency({ preferred: 'GBP', destination: 'JP' })).toBe('GBP');
    const inferred = Object.fromEntries(['JP', 'US', 'GB', 'CA', 'AU', 'AE'].map((c) => [c, visitorCurrency({ destination: c })]));
    expect(inferred).toEqual({ JP: 'JPY', US: 'USD', GB: 'GBP', CA: 'CAD', AU: 'AUD', AE: 'AED' });
    expect(visitorCurrency({ preferred: 'nonsense', destination: 'JP' })).toBe('JPY');
    expect(visitorCurrency({ destination: 'DE', fallbackFor: (c) => getCountry(c)?.defaultCurrency })).toBe('EUR');
    expect(visitorCurrency({ preferred: 'INR', destination: 'JP' })).toBeUndefined(); // INR is already shown
    expect(visitorCurrency({})).toBeUndefined();
  });

  it('converts INR paise with the configured rates, and says nothing when there is no rate', () => {
    // ₹10,000.00 at ¥0.59 per rupee-unit: 10000 / 0.590646 = ¥16,931 (JPY has no minor unit)
    expect(approxFromInr(1_000_000, 'JPY', { JPY: 0.590646 })).toEqual({ amount: 16931, currency: 'JPY' });
    expect(approxFromInr(1_000_000, 'USD', { USD: 93.36 })).toEqual({ amount: 10711, currency: 'USD' });
    expect(approxFromInr(1_000_000, 'CAD', { USD: 93.36 })).toBeUndefined();
    expect(approxFromInr(1_000_000, 'CAD', { CAD: 0 })).toBeUndefined();
  });
});

describe('supported destinations (single source of truth)', () => {
  it('names every EU country and groups them under Europe', async () => {
    const { SUPPORTED_DESTINATIONS, SUPPORTED_DESTINATION_CODES } = await import('../destinations');
    const { describeDestinations } = await import('../countries');
    expect(SUPPORTED_DESTINATIONS.filter((d) => d.region === 'Europe').map((d) => d.code).sort()).toEqual([...EU_MEMBER_STATES].sort());
    const text = describeDestinations(SUPPORTED_DESTINATION_CODES);
    expect(text).toContain('Europe (27 countries: Austria, ');
    expect(text).toContain('Sweden)');
    expect(text.startsWith('Australia, Canada, Japan, United Arab Emirates, United Kingdom, United States and Europe')).toBe(true);
  });
  it('follows the list: removing a country removes it from the text', async () => {
    const { describeDestinations } = await import('../countries');
    expect(describeDestinations(['JP', 'DE', 'FR'])).toBe('Japan and Europe (2 countries: France, Germany)');
  });
});
