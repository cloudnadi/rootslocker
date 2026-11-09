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

/** The one warning that only means "nobody has checked this yet". It is not a restriction. */
export const PENDING_WARNING_KEY = 'restriction.warning.UNVERIFIED';

export type EligibilityState =
  /** Nothing recorded against the item and staff have confirmed it: nothing to say, or a small "Eligible". */
  | 'ELIGIBLE'
  /** Not checked yet. Our team does this before shipping; the customer has nothing to do. */
  | 'PENDING'
  /** Staff recorded a real restriction, flag or blocked country: show it with its reason. */
  | 'RESTRICTED';

/**
 * What to tell the customer about an item's eligibility. "Not yet verified" is a different thing from "restricted":
 * only a restriction, flag or blocked destination recorded by staff counts as one, and it wins over "pending".
 */
export function eligibilityState(r: Pick<RestrictionCheck, 'blockingFlags' | 'warningKeys'> & { eligibility?: ShippingEligibility }): EligibilityState {
  if (r.blockingFlags.length > 0 || r.warningKeys.some((k) => k !== PENDING_WARNING_KEY)) return 'RESTRICTED';
  if (r.eligibility === 'UNVERIFIED' || r.warningKeys.includes(PENDING_WARNING_KEY)) return 'PENDING';
  return 'ELIGIBLE';
}

/** The specific reasons staff recorded (blocking flags first), as i18n keys; the "not checked yet" line is never a reason. */
export function restrictionReasonKeys(r: Pick<RestrictionCheck, 'blockingFlags' | 'warningKeys'>): string[] {
  return [...r.blockingFlags.map((f) => `restriction.flags.${f}`), ...r.warningKeys.filter((k) => k !== PENDING_WARNING_KEY)];
}
