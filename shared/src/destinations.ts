/**
 * Where RootsLocker ships.
 *
 * THE one list of countries we ship to. Add or remove a country here and everything follows, with no other
 * edit: the shipping calculator, Can I Ship This?, register and profile country selects, gift-hamper recipients,
 * home tiles, footer, FAQ (text and structured data), the shipping policy and the server checks that refuse an
 * address, quote or gift outside this list. There is no admin setting for it (it was removed on purpose, so
 * two lists can never disagree). Every page reads it through the same helpers (groupDestinations,
 * describeDestinations).
 *
 * `region` is an optional label that groups countries under one name ("Europe (11 countries: …)").
 */
export interface SupportedDestination {
  /** ISO 3166-1 alpha-2 code; must exist in COUNTRIES. */
  code: string;
  region?: 'Europe';
  /** Shown as its own tile on the home page and as a row in the Plans & Pricing rate table. */
  featured?: boolean;
}

const europe = (codes: readonly string[]): SupportedDestination[] => codes.map((code) => ({ code, region: 'Europe' as const }));

/** The default destination list (28 countries). Administrators may change the live list in Admin → Configuration. */
export const SUPPORTED_DESTINATIONS: readonly SupportedDestination[] = [
  { code: 'JP', featured: true },
  { code: 'US', featured: true },
  { code: 'GB', featured: true },
  { code: 'CA', featured: true },
  { code: 'AU', featured: true },
  { code: 'AE', featured: true },
  { code: 'BH' },
  { code: 'HK' },
  { code: 'KW' },
  { code: 'MY' },
  { code: 'NZ' },
  { code: 'OM' },
  { code: 'QA' },
  { code: 'SA' },
  { code: 'SG' },
  { code: 'KR' },
  { code: 'CH' },
  ...europe(['BE', 'FR', 'DE', 'IE', 'IT', 'LU', 'MT', 'NL', 'PL', 'ES', 'SE']),
];

/** ISO codes of every supported destination (the default for the admin setting). */
export const SUPPORTED_DESTINATION_CODES: readonly string[] = SUPPORTED_DESTINATIONS.map((d) => d.code);

/**
 * Countries a saved address can be in: every destination we ship to, plus India for domestic addresses (gift
 * recipients and billing in India). Nothing else, so a customer cannot save an address we cannot serve (BUG-016).
 */
export const ADDRESS_COUNTRY_CODES: readonly string[] = [...SUPPORTED_DESTINATION_CODES, 'IN'];

export const isAddressCountry = (code: string | undefined) => !!code && ADDRESS_COUNTRY_CODES.includes(code.toUpperCase());

/** Label for a region of countries, written the same way everywhere. */
export const regionLabel = (region: string, count: number) => `${region} (${count} ${count === 1 ? 'country' : 'countries'})`;
