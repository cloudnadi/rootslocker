import { describe, expect, it } from 'vitest';
import { hasPermission, permissionsForRoles } from '../rbac';
import { assertTransition, canTransition, SHIPMENT_TRANSITIONS, LOCKER_ITEM_TRANSITIONS } from '../workflows';
import { checkRestrictions } from '../restrictions';

describe('rbac', () => {
  it('super admin has every permission', () => {
    expect(hasPermission(['SUPER_ADMIN'], 'config:write')).toBe(true);
  });
  it('support cannot refund or write config', () => {
    expect(hasPermission(['SUPPORT'], 'refunds:write')).toBe(false);
    expect(hasPermission(['SUPPORT'], 'config:write')).toBe(false);
  });
  it('ignores unknown groups (e.g. customers)', () => {
    expect(permissionsForRoles(['customers', 'nonsense']).size).toBe(0);
  });
  it('combines roles', () => {
    const p = permissionsForRoles(['FINANCE', 'CONTENT_MANAGER']);
    expect(p.has('refunds:write') && p.has('catalog:write')).toBe(true);
  });
});

describe('workflows', () => {
  it('allows forward shipment transitions and rejects impossible ones', () => {
    expect(canTransition(SHIPMENT_TRANSITIONS, 'IN_TRANSIT', 'CUSTOMS')).toBe(true);
    expect(canTransition(SHIPMENT_TRANSITIONS, 'DELIVERED', 'PACKED')).toBe(false);
    expect(() => assertTransition('LockerItem', LOCKER_ITEM_TRANSITIONS, 'SHIPPED', 'STORED')).toThrow(/cannot change/);
  });
});

describe('restrictions', () => {
  it('never treats unverified items as allowed', () => {
    const r = checkRestrictions({ flags: [], eligibility: 'UNVERIFIED' });
    expect(r.eligibility).toBe('UNVERIFIED');
    expect(r.warningKeys).toContain('restriction.warning.UNVERIFIED');
  });
  it('blocks items not available for international shipping', () => {
    const r = checkRestrictions({ flags: ['NOT_INTERNATIONAL'], eligibility: 'ALLOWED' });
    expect(r.canProceed).toBe(false);
  });
  it('blocks country-specific restrictions', () => {
    const r = checkRestrictions({
      flags: ['FOOD', 'PERISHABLE'],
      eligibility: 'ALLOWED',
      destinationCountry: 'au',
      countryRestrictions: { AU: ['PERISHABLE'] },
    });
    expect(r.blockingFlags).toEqual(['PERISHABLE']);
    expect(r.warningKeys).toContain('restriction.warning.FOOD');
  });
  it('respects product allowed-country lists', () => {
    const r = checkRestrictions({ flags: [], eligibility: 'ALLOWED', destinationCountry: 'US', allowedCountries: ['JP'] });
    expect(r.canProceed).toBe(false);
  });
});
