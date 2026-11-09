import { beforeAll, describe, expect, it } from 'vitest';
import { createHarness } from './harness';

describe('authorization: customers cannot access each other’s data', () => {
  const h = createHarness();
  const alice = { sub: 'alice' };
  const bob = { sub: 'bob' };
  const ops = { sub: 'ops', groups: ['OPERATIONS'] };
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    const a = await h.ok(alice, 'POST', '/auth/profile', { fullName: 'Alice', country: 'JP', preferredCurrency: 'JPY' });
    await h.ok(bob, 'POST', '/auth/profile', { fullName: 'Bob', country: 'GB', preferredCurrency: 'GBP' });
    ids.item = (await h.ok(ops, 'POST', '/admin/locker-items', { noPhotosReason: 'test fixture', lockerId: a.lockerId, productName: 'Private', weightGrams: 100, condition: 'GOOD' })).id;
    ids.sr = (await h.ok(alice, 'POST', '/me/shopping-requests', { items: [{ productName: 'Secret', quantity: 1 }] })).id;
    ids.address = (await h.ok(alice, 'POST', '/me/addresses', { type: 'SHIPPING', name: 'A', line1: 'x', city: 'Tokyo', postalCode: '1000001', country: 'JP', phone: '+81 90 0000 0000' })).id;
    ids.ticket = (await h.ok(alice, 'POST', '/me/support/tickets', { category: 'GENERAL', subject: 'Hi', message: 'Private message' })).id;
  });

  const probes: [string, string, (i: Record<string, string>) => string, unknown?][] = [
    ['read locker item', 'GET', (i) => `/me/locker/items/${i.item}`],
    ['read item photos', 'GET', (i) => `/me/locker/items/${i.item}/photos`],
    ['read shopping request', 'GET', (i) => `/me/shopping-requests/${i.sr}`],
    ['cancel shopping request', 'POST', (i) => `/me/shopping-requests/${i.sr}/cancel`, {}],
    ['edit address', 'PATCH', (i) => `/me/addresses/${i.address}`, { city: 'Hacked' }],
    ['delete address', 'DELETE', (i) => `/me/addresses/${i.address}`],
    ['read ticket', 'GET', (i) => `/me/support/tickets/${i.ticket}`],
    ['reply to ticket', 'POST', (i) => `/me/support/tickets/${i.ticket}/messages`, { message: 'x' }],
  ];

  it.each(probes)('bob cannot %s', async (_name, method, path, body) => {
    const res = await h.call(bob, method, path(ids), body);
    expect(res.status).toBe(404);
  });

  it('bob cannot consolidate alice’s items', async () => {
    const bobAddr = await h.ok(bob, 'POST', '/me/addresses', { type: 'SHIPPING', name: 'B', line1: 'x', city: 'London', postalCode: 'SW1A 1AA', country: 'GB', phone: '+44 7700 900000' });
    const res = await h.call(bob, 'POST', '/me/consolidations', { itemIds: [ids.item], addressId: bobAddr.id });
    expect(res.status).toBe(404);
  });

  it('lists only the caller’s own records', async () => {
    const items = await h.ok(bob, 'GET', '/me/locker/items');
    const requests = await h.ok(bob, 'GET', '/me/shopping-requests');
    expect(items.items).toHaveLength(0);
    expect(requests.items).toHaveLength(0);
  });

  it('never returns internal ticket notes to customers', async () => {
    await h.ok({ sub: 'support', groups: ['SUPPORT'] }, 'POST', `/admin/support/tickets/${ids.ticket}/messages`, { message: 'Internal: VIP', internal: true });
    const t = await h.ok(alice, 'GET', `/me/support/tickets/${ids.ticket}`);
    expect(t.messages.some((m: any) => m.body.includes('VIP'))).toBe(false);
  });

  it('unauthenticated requests are rejected', async () => {
    expect((await h.call(null, 'GET', '/me/locker')).status).toBe(401);
    expect((await h.call(null, 'GET', '/admin/customers')).status).toBe(401);
  });
});
