/**
 * THE source of truth for where RootsLocker ships.
 *
 * Add or remove a country here and every page follows: the footer, FAQ, shipping policy,
 * gift-hamper text and recipient list, home-page tiles, shipping calculator, Can I Ship This?
 * and the note under the sign-up country field. The same list seeds the admin
 * "Supported destination countries" setting (`PlatformConfig.supportedCountries`), which
 * administrators may then change at runtime; pages read the live setting.
 *
 * `region` is an optional label that groups countries ("Europe" = the 27 EU member states).
 */
export interface SupportedDestination {
  /** ISO 3166-1 alpha-2 code; must exist in COUNTRIES. */
  code: string;
  region?: 'Europe';
}

const europe = (codes: readonly string[]): SupportedDestination[] => codes.map((code) => ({ code, region: 'Europe' as const }));

export const SUPPORTED_DESTINATIONS: readonly SupportedDestination[] = [
  { code: 'JP' },
  { code: 'US' },
  { code: 'GB' },
  { code: 'CA' },
  { code: 'AU' },
  { code: 'AE' },
  ...europe(['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE']),
];

/** ISO codes of every supported destination (the default for the admin setting). */
export const SUPPORTED_DESTINATION_CODES: readonly string[] = SUPPORTED_DESTINATIONS.map((d) => d.code);

/** Label for a region of countries, written the same way everywhere. */
export const regionLabel = (region: string, count: number) => `${region} (${count} ${count === 1 ? 'country' : 'countries'})`;
