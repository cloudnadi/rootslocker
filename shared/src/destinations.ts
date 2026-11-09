/**
 * Where RootsLocker ships.
 *
 * The LIVE list is the admin setting "Supported destination countries" (`PlatformConfig.supportedCountries`):
 * add a country there and the calculator, Can I Ship This?, register, hampers, footer, FAQ and the shipping
 * policy all follow, with no code change. Every page reads it through the same helpers (groupDestinations,
 * describeDestinations). This file is the DEFAULT: it seeds a new environment and is the fallback while the
 * live list loads. The website build also saves the live list (frontend/scripts/snapshot-content.mjs), so the
 * parts that are written into the page HTML (footer, FAQ structured data…) show it from the first byte.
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

/** Label for a region of countries, written the same way everywhere. */
export const regionLabel = (region: string, count: number) => `${region} (${count} ${count === 1 ? 'country' : 'countries'})`;
