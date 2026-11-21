import { describe, expect, it } from 'vitest';
import { checkRestrictions, eligibilityState, restrictionReasonKeys } from '../restrictions';

const check = (o: Partial<Parameters<typeof checkRestrictions>[0]> = {}) => checkRestrictions({ flags: [], eligibility: 'ALLOWED', ...o });

describe('what an item\'s eligibility means to the customer', () => {
  it('not yet verified is "pending", never a restriction, and gives no reasons', () => {
    const r = check({ eligibility: 'UNVERIFIED' });
    expect(r.warningKeys).toEqual(['restriction.warning.UNVERIFIED']);
    expect(eligibilityState(r)).toBe('PENDING');
    expect(restrictionReasonKeys(r)).toEqual([]);
  });

  it('verified with nothing recorded is eligible', () => expect(eligibilityState(check())).toBe('ELIGIBLE'));

  it('a restriction recorded by staff is a restriction, with its specific reason', () => {
    const r = check({ eligibility: 'RESTRICTED' });
    expect(eligibilityState(r)).toBe('RESTRICTED');
    expect(restrictionReasonKeys(r)).toEqual(['restriction.warning.RESTRICTED']);
  });

  it('a flag staff recorded counts too (and so does a blocked destination)', () => {
    expect(eligibilityState(check({ flags: ['LIQUID'] }))).toBe('RESTRICTED');
    const blocked = check({ flags: ['FOOD'], countryRestrictions: { JP: ['FOOD'] }, destinationCountry: 'JP' });
    expect(blocked.canProceed).toBe(false);
    expect(eligibilityState(blocked)).toBe('RESTRICTED');
    expect(restrictionReasonKeys(blocked)[0]).toBe('restriction.flags.FOOD');
  });

  it('a real restriction wins over "not yet verified", and the pending line is not listed as a reason', () => {
    const r = check({ eligibility: 'UNVERIFIED', flags: ['FRAGILE'] });
    expect(eligibilityState(r)).toBe('RESTRICTED');
    expect(restrictionReasonKeys(r)).toEqual(['restriction.warning.FRAGILE']);
  });
});
