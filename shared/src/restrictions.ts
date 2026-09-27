import type { RestrictionFlag, ShippingEligibility } from './statuses';

export interface RestrictionCheck {
  eligibility: ShippingEligibility;
  flags: RestrictionFlag[];
  blockingFlags: RestrictionFlag[];
  /** Translation keys for warnings to show the customer before checkout/shipping. */
  warningKeys: string[];
  canProceed: boolean;
}

const WARNING_FLAGS: RestrictionFlag[] = ['FOOD', 'PERISHABLE', 'FRAGILE', 'LIQUID', 'BATTERY_ELECTRONIC', 'CUSTOMS_SENSITIVE'];

/**
 * Evaluates whether an item/product may be shipped to a destination.
 * IMPORTANT: `UNVERIFIED` eligibility never yields "allowed" — the customer sees a
 * "subject to verification" warning and an administrator must confirm before shipping.
 */
export function checkRestrictions(params: {
  flags: RestrictionFlag[];
  eligibility: ShippingEligibility;
  destinationCountry?: string;
  allowedCountries?: string[];
  countryRestrictions?: Record<string, RestrictionFlag[]>;
}): RestrictionCheck {
  const flags = [...new Set(params.flags)];
  const blocking: RestrictionFlag[] = [];
  const warnings: string[] = [];

  if (params.eligibility === 'NOT_ALLOWED' || flags.includes('NOT_INTERNATIONAL')) {
    blocking.push('NOT_INTERNATIONAL');
  }
  if (flags.includes('RESTRICTED') || params.eligibility === 'RESTRICTED') {
    warnings.push('restriction.warning.RESTRICTED');
  }
  const country = params.destinationCountry?.toUpperCase();
  if (country) {
    if (params.allowedCountries && params.allowedCountries.length && !params.allowedCountries.includes(country)) {
      blocking.push('COUNTRY_RESTRICTED');
    }
    const banned = params.countryRestrictions?.[country] ?? [];
    for (const f of flags) if (banned.includes(f)) blocking.push(f);
  }
  if (flags.includes('COUNTRY_RESTRICTED')) warnings.push('restriction.warning.COUNTRY_RESTRICTED');
  for (const f of WARNING_FLAGS) if (flags.includes(f)) warnings.push(`restriction.warning.${f}`);
  if (params.eligibility === 'UNVERIFIED') warnings.push('restriction.warning.UNVERIFIED');

  const uniqueBlocking = [...new Set(blocking)];
  return {
    eligibility: uniqueBlocking.length ? 'NOT_ALLOWED' : params.eligibility,
    flags,
    blockingFlags: uniqueBlocking,
    warningKeys: [...new Set(warnings)],
    canProceed: uniqueBlocking.length === 0,
  };
}
