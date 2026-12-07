import { describe, expect, it } from 'vitest';
import { adminRouter } from '../api/admin-routes';
import { customerRouter } from '../api/customer-routes';
import { resolveAdminAuth, resolveCustomerAuth } from '../auth/context';
import { createHttpHandler } from '../lib/http';
import { adminUpdateItem, receivePackage } from '../services/locker';
import { createAddress } from '../services/profile';
import { ADMIN, customer, event, testDeps } from './helpers';

const as = (sub: string, groups: string[] = []) => ({ sub, email: `${sub}@example.com`, 'cognito:groups': groups });
let n = 0;
const key = () => `key-${++n}-abcdefgh`;
const json = (res: { body: string }) => JSON.parse(res.body);

async function setup() {
  const t = testDeps();
  const get = () => t.deps;
  const adminApi = createHttpHandler({ name: 'a', router: adminRouter(get), resolveAuth: resolveAdminAuth });
  const customerApi = createHttpHandler({ name: 'c', router: customerRouter(get), resolveAuth: resolveCustomerAuth });
  const u = await customer(t.deps, 'u1');
  const addr = await createAddress(t.deps, 'u1', { type: 'SHIPPING', name: 'Asha Menon', line1: '1-2-3 Roppongi', city: 'Tokyo', postalCode: '106-0032', country: 'JP', phone: '+81 90 0000 0000' });
  const stored = async (name: string, userLocker = u.lockerId) => {
    const i = await receivePackage(t.deps, { lockerId: userLocker, noPhotosReason: 'test fixture', productName: name, weightGrams: 800, condition: 'GOOD' }, ADMIN);
    return adminUpdateItem(t.deps, i.id, { expectedVersion: i.version, status: 'STORED', shippingEligibility: 'ALLOWED' }, ADMIN);
  };
  const item = await stored('Saree');
  const create = (payload: Record<string, unknown>, groups = ['OPERATIONS'], sub = 'staff-1') =>
    adminApi(event('POST', '/admin/shipments/on-behalf', { claims: as(sub, groups), body: { customerId: 'u1', submissionKey: key(), itemIds: [item.id], addressId: addr.id, acknowledgeWarnings: true, ...payload } }));
  return { ...t, adminApi, customerApi, create, item, addr, stored };
}

describe('shipments requested on behalf of a customer', () => {
  it('creates the shipment for the customer, from their own items and address, with attribution', async () => {
    const { deps, create, item } = await setup();
    const res = await create({}, ['SUPER_ADMIN']);
    expect(res.statusCode).toBe(201);
    const { shipment, duplicate, customerNotified } = json(res);
    expect(duplicate).toBe(false);
    expect(customerNotified).toBe(false);
    expect(shipment).toMatchObject({ userId: 'u1', status: 'CONSOLIDATION_REQUESTED', itemIds: [item.id], requestSource: 'admin_created', createdByStaff: { id: 'staff-1', email: 'staff-1@example.com' }, destinationAddress: { city: 'Tokyo', country: 'JP' } });
    expect(shipment.shipmentNumber).toMatch(/^SH-/);
    expect((await deps.repos.items.getOrThrow(item.id)).status).toBe('CONSOLIDATION_REQUESTED');
    expect((await deps.repos.audit.forUser('u1')).map((a) => a.action)).toContain('shipment.created_on_behalf');
  });

  it('allows Super Admin and Operations only', async () => {
    const { create } = await setup();
    for (const role of ['SUPPORT', 'SHOPPING_AGENT', 'FINANCE', 'CONTENT_MANAGER']) expect((await create({}, [role])).statusCode).toBe(403);
    expect((await create({}, ['OPERATIONS'])).statusCode).toBe(201);
  });

  it('is idempotent: the same submission key returns the shipment already created', async () => {
    const { deps, create } = await setup();
    const k = key();
    const first = json(await create({ submissionKey: k }));
    const again = json(await create({ submissionKey: k }));
    expect(again.duplicate).toBe(true);
    expect(again.shipment.id).toBe(first.shipment.id);
    expect(await deps.repos.shipments.listAllByOwner('u1')).toHaveLength(1);
  });

  it('keeps the customer rules: unknown customer, other customers’ items, items not in the locker, other addresses', async () => {
    const { deps, create, stored } = await setup();
    expect((await create({ customerId: 'nobody' })).statusCode).toBe(400);
    const other = await customer(deps, 'u2');
    const theirs = await stored('Lamp', other.lockerId);
    expect((await create({ itemIds: [theirs.id] })).statusCode).toBe(404);
    const otherAddr = await createAddress(deps, 'u2', { type: 'SHIPPING', name: 'B', line1: '9 Street', city: 'Osaka', postalCode: '530-0001', country: 'JP', phone: '+81 90 1111 1111' });
    expect((await create({ addressId: otherAddr.id })).statusCode).toBe(404);
    const received = await receivePackage(deps, { lockerId: (await customer(deps, 'u3')).lockerId, noPhotosReason: 'fixture', productName: 'Box', weightGrams: 100, condition: 'GOOD' }, ADMIN);
    expect((await create({ customerId: 'u3', itemIds: [received.id] })).statusCode).toBeGreaterThanOrEqual(400);
  });

  it('notifies the customer only when asked', async () => {
    const { deps, create, stored } = await setup();
    const count = async () => (await deps.repos.notifications.listAllByOwner('u1')).filter((x) => x.event === 'SHIPMENT_CREATED').length;
    await create({});
    expect(await count()).toBe(0);
    const second = await stored('Shawl');
    expect(json(await create({ itemIds: [second.id], notifyCustomer: true })).customerNotified).toBe(true);
    expect(await count()).toBe(1);
  });

  it('never shows the customer how it was requested or by whom', async () => {
    const { adminApi, customerApi, create } = await setup();
    const { shipment } = json(await create({}));
    const mine = (path: string) => customerApi(event('GET', path, { claims: as('u1') }));
    for (const path of ['/me/shipments', `/me/shipments/${shipment.id}`]) {
      const text = (await mine(path)).body;
      for (const secret of ['requestSource', 'createdByStaff', 'submissionKey', 'staff-1']) expect(text).not.toContain(secret);
    }
    const staff = await adminApi(event('GET', `/admin/shipments/${shipment.id}`, { claims: as('staff-1', ['OPERATIONS']) }));
    expect(json(staff)).toMatchObject({ requestSource: 'admin_created' });
  });

  it('previews the estimate for the customer’s items', async () => {
    const { adminApi, item } = await setup();
    const res = await adminApi(event('POST', '/admin/customers/u1/shipping-estimate', { claims: as('staff-1', ['OPERATIONS']), body: { itemIds: [item.id] } }));
    expect(res.statusCode).toBe(200);
    expect(json(res)).toMatchObject({ itemCount: 1, totalWeightGrams: 800 });
    expect((await adminApi(event('POST', '/admin/customers/u1/shipping-estimate', { claims: as('s', ['SUPPORT']), body: { itemIds: [item.id] } }))).statusCode).toBe(403);
  });
});
