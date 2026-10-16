import type { CurrencyCode } from './currency';

/**
 * Country metadata drives the country-aware experience (currency, address format, services).
 * ROOTSLOCKER serves customers worldwide: no country is privileged in code. The visitor's
 * country is detected from the browser (or chosen) and which destinations are actually
 * *enabled* for shipping is controlled by admin configuration (`supportedCountries`).
 * Countries whose currency is not yet supported default to USD or EUR.
 */
export interface CountryInfo {
  code: string; // ISO 3166-1 alpha-2
  name: string;
  defaultCurrency: CurrencyCode;
  /** Label used for the postal code field. */
  postalCodeLabel: string;
  postalCodePattern?: string;
  /** Label for state/province/prefecture. */
  regionLabel: string;
  /** Order in which address lines are typically written, for display hints. */
  addressOrder: 'postal-first' | 'street-first';
  phonePrefix: string;
}

const LIST: CountryInfo[] = [
  { code: 'AE', name: 'United Arab Emirates', defaultCurrency: 'AED', postalCodeLabel: 'PO Box', regionLabel: 'Emirate', addressOrder: 'street-first', phonePrefix: '+971' },
  { code: 'AU', name: 'Australia', defaultCurrency: 'AUD', postalCodeLabel: 'Postcode', postalCodePattern: '^\\d{4}$', regionLabel: 'State', addressOrder: 'street-first', phonePrefix: '+61' },
  { code: 'BE', name: 'Belgium', defaultCurrency: 'EUR', postalCodeLabel: 'Postcode', postalCodePattern: '^\\d{4}$', regionLabel: 'Province', addressOrder: 'street-first', phonePrefix: '+32' },
  { code: 'BH', name: 'Bahrain', defaultCurrency: 'USD', postalCodeLabel: 'Block / postal code', regionLabel: 'Governorate', addressOrder: 'street-first', phonePrefix: '+973' },
  { code: 'CA', name: 'Canada', defaultCurrency: 'USD', postalCodeLabel: 'Postal code', postalCodePattern: '^[A-Za-z]\\d[A-Za-z] ?\\d[A-Za-z]\\d$', regionLabel: 'Province', addressOrder: 'street-first', phonePrefix: '+1' },
  { code: 'CH', name: 'Switzerland', defaultCurrency: 'EUR', postalCodeLabel: 'Postcode', postalCodePattern: '^\\d{4}$', regionLabel: 'Canton', addressOrder: 'street-first', phonePrefix: '+41' },
  { code: 'DE', name: 'Germany', defaultCurrency: 'EUR', postalCodeLabel: 'Postleitzahl', postalCodePattern: '^\\d{5}$', regionLabel: 'State', addressOrder: 'street-first', phonePrefix: '+49' },
  { code: 'ES', name: 'Spain', defaultCurrency: 'EUR', postalCodeLabel: 'Código postal', postalCodePattern: '^\\d{5}$', regionLabel: 'Province', addressOrder: 'street-first', phonePrefix: '+34' },
  { code: 'FR', name: 'France', defaultCurrency: 'EUR', postalCodeLabel: 'Code postal', postalCodePattern: '^\\d{5}$', regionLabel: 'Region', addressOrder: 'street-first', phonePrefix: '+33' },
  { code: 'GB', name: 'United Kingdom', defaultCurrency: 'GBP', postalCodeLabel: 'Postcode', postalCodePattern: '^[A-Za-z]{1,2}\\d[A-Za-z\\d]? ?\\d[A-Za-z]{2}$', regionLabel: 'County', addressOrder: 'street-first', phonePrefix: '+44' },
  { code: 'HK', name: 'Hong Kong', defaultCurrency: 'USD', postalCodeLabel: 'Postal code', regionLabel: 'District', addressOrder: 'street-first', phonePrefix: '+852' },
  { code: 'IE', name: 'Ireland', defaultCurrency: 'EUR', postalCodeLabel: 'Eircode', regionLabel: 'County', addressOrder: 'street-first', phonePrefix: '+353' },
  { code: 'IT', name: 'Italy', defaultCurrency: 'EUR', postalCodeLabel: 'CAP', postalCodePattern: '^\\d{5}$', regionLabel: 'Province', addressOrder: 'street-first', phonePrefix: '+39' },
  { code: 'JP', name: 'Japan', defaultCurrency: 'JPY', postalCodeLabel: 'Postal code', postalCodePattern: '^\\d{3}-?\\d{4}$', regionLabel: 'Prefecture', addressOrder: 'postal-first', phonePrefix: '+81' },
  { code: 'KR', name: 'South Korea', defaultCurrency: 'USD', postalCodeLabel: 'Postal code', postalCodePattern: '^\\d{5}$', regionLabel: 'Province', addressOrder: 'postal-first', phonePrefix: '+82' },
  { code: 'KW', name: 'Kuwait', defaultCurrency: 'USD', postalCodeLabel: 'Postal code', regionLabel: 'Governorate', addressOrder: 'street-first', phonePrefix: '+965' },
  { code: 'MY', name: 'Malaysia', defaultCurrency: 'SGD', postalCodeLabel: 'Postcode', postalCodePattern: '^\\d{5}$', regionLabel: 'State', addressOrder: 'street-first', phonePrefix: '+60' },
  { code: 'NL', name: 'Netherlands', defaultCurrency: 'EUR', postalCodeLabel: 'Postcode', regionLabel: 'Province', addressOrder: 'street-first', phonePrefix: '+31' },
  { code: 'NZ', name: 'New Zealand', defaultCurrency: 'AUD', postalCodeLabel: 'Postcode', postalCodePattern: '^\\d{4}$', regionLabel: 'Region', addressOrder: 'street-first', phonePrefix: '+64' },
  { code: 'OM', name: 'Oman', defaultCurrency: 'USD', postalCodeLabel: 'Postal code', regionLabel: 'Governorate', addressOrder: 'street-first', phonePrefix: '+968' },
  { code: 'QA', name: 'Qatar', defaultCurrency: 'USD', postalCodeLabel: 'PO Box', regionLabel: 'Municipality', addressOrder: 'street-first', phonePrefix: '+974' },
  { code: 'SA', name: 'Saudi Arabia', defaultCurrency: 'USD', postalCodeLabel: 'Postal code', regionLabel: 'Province', addressOrder: 'street-first', phonePrefix: '+966' },
  { code: 'SE', name: 'Sweden', defaultCurrency: 'EUR', postalCodeLabel: 'Postnummer', regionLabel: 'County', addressOrder: 'street-first', phonePrefix: '+46' },
  { code: 'SG', name: 'Singapore', defaultCurrency: 'SGD', postalCodeLabel: 'Postal code', postalCodePattern: '^\\d{6}$', regionLabel: 'Region', addressOrder: 'street-first', phonePrefix: '+65' },
  { code: 'US', name: 'United States', defaultCurrency: 'USD', postalCodeLabel: 'ZIP code', postalCodePattern: '^\\d{5}(-\\d{4})?$', regionLabel: 'State', addressOrder: 'street-first', phonePrefix: '+1' },
  { code: 'IN', name: 'India', defaultCurrency: 'INR', postalCodeLabel: 'PIN code', postalCodePattern: '^\\d{6}$', regionLabel: 'State', addressOrder: 'street-first', phonePrefix: '+91' },
];

/** All countries, alphabetical (India last — it is the origin, not a destination). */
export const COUNTRIES: CountryInfo[] = LIST;

/** Destination countries a customer can live in / ship to (everything except India). */
export const DESTINATION_COUNTRIES: CountryInfo[] = LIST.filter((c) => c.code !== 'IN');

export function getCountry(code: string): CountryInfo | undefined {
  return COUNTRIES.find((c) => c.code === code.toUpperCase());
}
