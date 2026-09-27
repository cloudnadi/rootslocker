import type { CurrencyCode } from './currency';

/**
 * Country metadata drives the country-aware experience (currency, address format, services).
 * Nothing here is Japan-specific in code — Japan is simply the first entry with `priority`.
 * Which countries are actually *enabled* for shipping is controlled by admin configuration.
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
  priority?: boolean;
}

export const COUNTRIES: CountryInfo[] = [
  { code: 'JP', name: 'Japan', defaultCurrency: 'JPY', postalCodeLabel: 'Postal code', postalCodePattern: '^\\d{3}-?\\d{4}$', regionLabel: 'Prefecture', addressOrder: 'postal-first', phonePrefix: '+81', priority: true },
  { code: 'US', name: 'United States', defaultCurrency: 'USD', postalCodeLabel: 'ZIP code', postalCodePattern: '^\\d{5}(-\\d{4})?$', regionLabel: 'State', addressOrder: 'street-first', phonePrefix: '+1' },
  { code: 'GB', name: 'United Kingdom', defaultCurrency: 'GBP', postalCodeLabel: 'Postcode', regionLabel: 'County', addressOrder: 'street-first', phonePrefix: '+44' },
  { code: 'AE', name: 'United Arab Emirates', defaultCurrency: 'AED', postalCodeLabel: 'PO Box', regionLabel: 'Emirate', addressOrder: 'street-first', phonePrefix: '+971' },
  { code: 'SG', name: 'Singapore', defaultCurrency: 'SGD', postalCodeLabel: 'Postal code', postalCodePattern: '^\\d{6}$', regionLabel: 'Region', addressOrder: 'street-first', phonePrefix: '+65' },
  { code: 'AU', name: 'Australia', defaultCurrency: 'AUD', postalCodeLabel: 'Postcode', postalCodePattern: '^\\d{4}$', regionLabel: 'State', addressOrder: 'street-first', phonePrefix: '+61' },
  { code: 'DE', name: 'Germany', defaultCurrency: 'EUR', postalCodeLabel: 'Postleitzahl', postalCodePattern: '^\\d{5}$', regionLabel: 'State', addressOrder: 'street-first', phonePrefix: '+49' },
  { code: 'FR', name: 'France', defaultCurrency: 'EUR', postalCodeLabel: 'Code postal', postalCodePattern: '^\\d{5}$', regionLabel: 'Region', addressOrder: 'street-first', phonePrefix: '+33' },
  { code: 'NL', name: 'Netherlands', defaultCurrency: 'EUR', postalCodeLabel: 'Postcode', regionLabel: 'Province', addressOrder: 'street-first', phonePrefix: '+31' },
  { code: 'IE', name: 'Ireland', defaultCurrency: 'EUR', postalCodeLabel: 'Eircode', regionLabel: 'County', addressOrder: 'street-first', phonePrefix: '+353' },
  { code: 'CA', name: 'Canada', defaultCurrency: 'USD', postalCodeLabel: 'Postal code', regionLabel: 'Province', addressOrder: 'street-first', phonePrefix: '+1' },
  { code: 'NZ', name: 'New Zealand', defaultCurrency: 'AUD', postalCodeLabel: 'Postcode', regionLabel: 'Region', addressOrder: 'street-first', phonePrefix: '+64' },
  { code: 'QA', name: 'Qatar', defaultCurrency: 'USD', postalCodeLabel: 'PO Box', regionLabel: 'Municipality', addressOrder: 'street-first', phonePrefix: '+974' },
  { code: 'SA', name: 'Saudi Arabia', defaultCurrency: 'USD', postalCodeLabel: 'Postal code', regionLabel: 'Province', addressOrder: 'street-first', phonePrefix: '+966' },
  { code: 'IN', name: 'India', defaultCurrency: 'INR', postalCodeLabel: 'PIN code', postalCodePattern: '^\\d{6}$', regionLabel: 'State', addressOrder: 'street-first', phonePrefix: '+91' },
];

export function getCountry(code: string): CountryInfo | undefined {
  return COUNTRIES.find((c) => c.code === code.toUpperCase());
}
