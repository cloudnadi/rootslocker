import { describe, expect, it } from 'vitest';
import { ADDRESS_COUNTRY_CODES, SUPPORTED_DESTINATION_CODES } from '@rootslocker/shared';
import { createAddress, updateAddress } from '../services/profile';
import { testDeps } from './helpers';

const base = { type: 'SHIPPING', name: 'QA', line1: '1 Test Street', city: 'Town', phone: '+81 90 0000 0000' };

describe('BUG-016: addresses only in countries we serve', () => {
  it('lists every destination plus India, and nothing else', () => {
    expect([...ADDRESS_COUNTRY_CODES].sort()).toEqual([...SUPPORTED_DESTINATION_CODES, 'IN'].sort());
    for (const notServed of ['AT', 'PT', 'GR', 'DK', 'FI', 'BG', 'HR', 'CY', 'CZ']) expect(ADDRESS_COUNTRY_CODES).not.toContain(notServed);
  });

  it('saves an address in a destination or in India', async () => {
    const { deps } = testDeps();
    await expect(createAddress(deps, 'u1', { ...base, country: 'JP', postalCode: '150-0001' })).resolves.toHaveProperty('id');
    await expect(createAddress(deps, 'u1', { ...base, country: 'IN', postalCode: '682001' })).resolves.toHaveProperty('id');
  });

  it('refuses a country we do not ship to', async () => {
    const { deps } = testDeps();
    await expect(createAddress(deps, 'u1', { ...base, country: 'AT', postalCode: '1010' })).rejects.toMatchObject({ statusCode: 400, details: { country: 'unsupported' } });
    const jp = await createAddress(deps, 'u1', { ...base, country: 'JP', postalCode: '150-0001' });
    await expect(updateAddress(deps, 'u1', jp.id, { country: 'PT', postalCode: '1000-001' })).rejects.toMatchObject({ statusCode: 400 });
  });

  it('lets an address saved before the change keep its country when edited', async () => {
    const { deps } = testDeps();
    const now = new Date().toISOString();
    await deps.repos.addresses.create({ ...base, type: 'SHIPPING', id: 'old-at', userId: 'u1', country: 'AT', postalCode: '1010', region: '', isDefault: true, createdAt: now, updatedAt: now, version: 1 } as never);
    await expect(updateAddress(deps, 'u1', 'old-at', { line2: 'Top 3' })).resolves.toMatchObject({ country: 'AT', line2: 'Top 3' });
  });
});
