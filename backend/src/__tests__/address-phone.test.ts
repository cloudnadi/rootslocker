import { describe, expect, it } from 'vitest';
import { createAddress, updateAddress } from '../services/profile';
import { customer, testDeps } from './helpers';

const addr = (over: Record<string, unknown> = {}) => ({ type: 'SHIPPING', name: 'Asha Menon', line1: '1-2-3 Roppongi', city: 'Tokyo', region: 'Tokyo', postalCode: '106-0032', country: 'JP', phone: '+81 90 0000 0000', ...over });

async function setup() {
  const t = testDeps('2026-12-13T09:00:00.000Z');
  await customer(t.deps, 'u1', 'JP', 'JPY', false);
  return t;
}

describe('a phone number is required on shipping and billing addresses', () => {
  for (const type of ['SHIPPING', 'BILLING'] as const) {
    it(`rejects a ${type.toLowerCase()} address with no phone, a blank phone or one without a country code`, async () => {
      const { deps } = await setup();
      const { phone: _omit, ...noPhone } = addr({ type });
      await expect(createAddress(deps, 'u1', noPhone)).rejects.toThrow();
      await expect(createAddress(deps, 'u1', addr({ type, phone: '' }))).rejects.toThrow();
      await expect(createAddress(deps, 'u1', addr({ type, phone: '   ' }))).rejects.toThrow();
      await expect(createAddress(deps, 'u1', addr({ type, phone: '090 0000 0000' }))).rejects.toThrow();
      expect((await deps.repos.addresses.listAllByOwner('u1')).length).toBe(0);
    });

    it(`does not let an edit clear the phone on a ${type.toLowerCase()} address`, async () => {
      const { deps } = await setup();
      const a = await createAddress(deps, 'u1', addr({ type }));
      await expect(updateAddress(deps, 'u1', a.id, { phone: '' })).rejects.toThrow();
      await expect(updateAddress(deps, 'u1', a.id, { phone: null })).rejects.toThrow();
      expect((await deps.repos.addresses.getOrThrow(a.id)).phone).toBe('+81 90 0000 0000');
    });
  }
});

describe('a customer without a phone in their details gets the billing address number', () => {
  it('fills the profile phone from a new billing address, but never overwrites one the customer gave', async () => {
    const { deps } = await setup();
    expect((await deps.repos.users.getOrThrow('u1')).phone).toBeUndefined();
    await createAddress(deps, 'u1', addr({ type: 'SHIPPING', phone: '+81 80 1111 1111' }));
    expect((await deps.repos.users.getOrThrow('u1')).phone).toBeUndefined();
    const bill = await createAddress(deps, 'u1', addr({ type: 'BILLING' }));
    expect((await deps.repos.users.getOrThrow('u1')).phone).toBe('+81 90 0000 0000');
    await updateAddress(deps, 'u1', bill.id, { phone: '+81 70 2222 2222' });
    expect((await deps.repos.users.getOrThrow('u1')).phone).toBe('+81 90 0000 0000');
  });
});
