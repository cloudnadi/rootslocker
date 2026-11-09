import { DEFAULT_CONFIG } from '@rootslocker/shared';
import { env } from './env';

/**
 * The destination countries as of the website build: the live list saved from the API by the build
 * (scripts/snapshot-content.mjs), or the shared default. Usable in server and client components, so the
 * footer, FAQ structured data and other page text are written into the HTML from this one list.
 * In the browser the live setting (usePublicConfig) replaces it as soon as it has loaded.
 */
export const BUILD_SUPPORTED_COUNTRIES: string[] = env.supportedCountries ? env.supportedCountries.split(',').filter(Boolean) : [...DEFAULT_CONFIG.supportedCountries];
