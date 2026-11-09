import type { CurrencyCode } from './currency';
import { SUPPORTED_DESTINATION_CODES, regionLabel } from './destinations';

/**
 * Country metadata drives the country-aware experience (currency, address format, services).
 * RootsLocker serves customers worldwide: no country is privileged in code. The visitor's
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
  { code: 'CA', name: 'Canada', defaultCurrency: 'CAD', postalCodeLabel: 'Postal code', postalCodePattern: '^[A-Za-z]\\d[A-Za-z] ?\\d[A-Za-z]\\d$', regionLabel: 'Province', addressOrder: 'street-first', phonePrefix: '+1' },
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
  { code: 'AT', name: 'Austria', defaultCurrency: 'EUR', postalCodeLabel: 'Postcode', postalCodePattern: '^\\d{4}$', regionLabel: 'State', addressOrder: 'street-first', phonePrefix: '+43' },
  { code: 'BG', name: 'Bulgaria', defaultCurrency: 'EUR', postalCodeLabel: 'Postcode', postalCodePattern: '^\\d{4}$', regionLabel: 'Province', addressOrder: 'street-first', phonePrefix: '+359' },
  { code: 'HR', name: 'Croatia', defaultCurrency: 'EUR', postalCodeLabel: 'Postcode', postalCodePattern: '^\\d{5}$', regionLabel: 'County', addressOrder: 'street-first', phonePrefix: '+385' },
  { code: 'CY', name: 'Cyprus', defaultCurrency: 'EUR', postalCodeLabel: 'Postcode', postalCodePattern: '^\\d{4}$', regionLabel: 'District', addressOrder: 'street-first', phonePrefix: '+357' },
  { code: 'CZ', name: 'Czechia', defaultCurrency: 'EUR', postalCodeLabel: 'PSČ', postalCodePattern: '^\\d{3} ?\\d{2}$', regionLabel: 'Region', addressOrder: 'street-first', phonePrefix: '+420' },
  { code: 'DK', name: 'Denmark', defaultCurrency: 'EUR', postalCodeLabel: 'Postnummer', postalCodePattern: '^\\d{4}$', regionLabel: 'Region', addressOrder: 'street-first', phonePrefix: '+45' },
  { code: 'EE', name: 'Estonia', defaultCurrency: 'EUR', postalCodeLabel: 'Postcode', postalCodePattern: '^\\d{5}$', regionLabel: 'County', addressOrder: 'street-first', phonePrefix: '+372' },
  { code: 'FI', name: 'Finland', defaultCurrency: 'EUR', postalCodeLabel: 'Postinumero', postalCodePattern: '^\\d{5}$', regionLabel: 'Region', addressOrder: 'street-first', phonePrefix: '+358' },
  { code: 'GR', name: 'Greece', defaultCurrency: 'EUR', postalCodeLabel: 'Postcode', postalCodePattern: '^\\d{3} ?\\d{2}$', regionLabel: 'Region', addressOrder: 'street-first', phonePrefix: '+30' },
  { code: 'HU', name: 'Hungary', defaultCurrency: 'EUR', postalCodeLabel: 'Postcode', postalCodePattern: '^\\d{4}$', regionLabel: 'County', addressOrder: 'street-first', phonePrefix: '+36' },
  { code: 'LV', name: 'Latvia', defaultCurrency: 'EUR', postalCodeLabel: 'Postcode', postalCodePattern: '^(LV-)?\\d{4}$', regionLabel: 'Municipality', addressOrder: 'street-first', phonePrefix: '+371' },
  { code: 'LT', name: 'Lithuania', defaultCurrency: 'EUR', postalCodeLabel: 'Postcode', postalCodePattern: '^(LT-)?\\d{5}$', regionLabel: 'County', addressOrder: 'street-first', phonePrefix: '+370' },
  { code: 'LU', name: 'Luxembourg', defaultCurrency: 'EUR', postalCodeLabel: 'Postcode', postalCodePattern: '^\\d{4}$', regionLabel: 'Canton', addressOrder: 'street-first', phonePrefix: '+352' },
  { code: 'MT', name: 'Malta', defaultCurrency: 'EUR', postalCodeLabel: 'Postcode', postalCodePattern: '^[A-Za-z]{3} ?\\d{2,4}$', regionLabel: 'Region', addressOrder: 'street-first', phonePrefix: '+356' },
  { code: 'PL', name: 'Poland', defaultCurrency: 'EUR', postalCodeLabel: 'Kod pocztowy', postalCodePattern: '^\\d{2}-?\\d{3}$', regionLabel: 'Voivodeship', addressOrder: 'street-first', phonePrefix: '+48' },
  { code: 'PT', name: 'Portugal', defaultCurrency: 'EUR', postalCodeLabel: 'Código postal', postalCodePattern: '^\\d{4}-?\\d{3}$', regionLabel: 'District', addressOrder: 'street-first', phonePrefix: '+351' },
  { code: 'RO', name: 'Romania', defaultCurrency: 'EUR', postalCodeLabel: 'Postcode', postalCodePattern: '^\\d{6}$', regionLabel: 'County', addressOrder: 'street-first', phonePrefix: '+40' },
  { code: 'SK', name: 'Slovakia', defaultCurrency: 'EUR', postalCodeLabel: 'PSČ', postalCodePattern: '^\\d{3} ?\\d{2}$', regionLabel: 'Region', addressOrder: 'street-first', phonePrefix: '+421' },
  { code: 'SI', name: 'Slovenia', defaultCurrency: 'EUR', postalCodeLabel: 'Postcode', postalCodePattern: '^\\d{4}$', regionLabel: 'Region', addressOrder: 'street-first', phonePrefix: '+386' },
  { code: 'IN', name: 'India', defaultCurrency: 'INR', postalCodeLabel: 'PIN code', postalCodePattern: '^\\d{6}$', regionLabel: 'State', addressOrder: 'street-first', phonePrefix: '+91' },
];

/** All countries, alphabetical by name (India last — it is the origin, not a destination). */
export const COUNTRIES: CountryInfo[] = [...LIST.filter((c) => c.code !== 'IN').sort((a, b) => a.name.localeCompare(b.name, 'en')), ...LIST.filter((c) => c.code === 'IN')];

/** Destination countries a customer can live in / ship to (everything except India). */
export const DESTINATION_COUNTRIES: CountryInfo[] = COUNTRIES.filter((c) => c.code !== 'IN');

/** The 27 member states of the European Union (ISO codes). "Europe" on the website means these. */
export const EU_MEMBER_STATES = [
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT',
  'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE',
] as const;

export const isEuMember = (code: string) => (EU_MEMBER_STATES as readonly string[]).includes(code.toUpperCase());

/** Splits destination codes into Europe (the EU member states) and everywhere else, each A–Z by name. */
export function groupDestinations(codes: readonly string[]): { europe: CountryInfo[]; other: CountryInfo[] } {
  const known = [...new Set(codes.map((c) => c.toUpperCase()))].map((c) => getCountry(c)).filter((c): c is CountryInfo => !!c && c.code !== 'IN');
  const byName = (a: CountryInfo, b: CountryInfo) => a.name.localeCompare(b.name, 'en');
  return { europe: known.filter((c) => isEuMember(c.code)).sort(byName), other: known.filter((c) => !isEuMember(c.code)).sort(byName) };
}

/** Readable country name for screens ("DE" → "Germany"); falls back to the code for unknown values. */
export function countryLabel(code: string | undefined | null): string {
  if (!code) return '';
  return getCountry(code)?.name ?? code;
}

export function getCountry(code: string): CountryInfo | undefined {
  return COUNTRIES.find((c) => c.code === code.toUpperCase());
}

/** ISO codes of the launch destinations: Japan, United States, United Kingdom, Canada, Australia, United Arab Emirates and the 27 EU member states ("Europe"). */
export const LAUNCH_DESTINATION_CODES: readonly string[] = SUPPORTED_DESTINATION_CODES;

/** The countries a new customer can pick when signing up or editing a profile: the launch destinations only. */
export const LAUNCH_DESTINATIONS: CountryInfo[] = DESTINATION_COUNTRIES.filter((c) => LAUNCH_DESTINATION_CODES.includes(c.code));

/**
 * Names the destinations in one consistent sentence fragment, used by every page:
 * "Australia, Canada, Japan, United Arab Emirates, United Kingdom, United States and Europe (27 countries: Austria, Belgium, …)".
 * The European Union member states are grouped under "Europe" and all named.
 */
export function describeDestinations(codes: readonly string[]): string {
  const { europe, other } = groupDestinations(codes);
  const parts = other.map((c) => c.name);
  if (europe.length) parts.push(`${regionLabel('Europe', europe.length).replace(/\)$/, '')}: ${europe.map((c) => c.name).join(', ')})`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : (parts[0] ?? '');
}

/** Replaces {{destinations}} in copy with the described list. */
export const fillDestinations = (text: string, codes: readonly string[]) => text.replace(/\{\{destinations\}\}/g, describeDestinations(codes));
