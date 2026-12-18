import { describe, expect, it } from 'vitest';
import { adminRouter } from '../api/admin-routes';
import { customerRouter } from '../api/customer-routes';
import { resolveAdminAuth, resolveCustomerAuth } from '../auth/context';
import { createHttpHandler } from '../lib/http';
import { searchCustomers } from '../services/admin-customers';
import { customer, event, testDeps } from './helpers';

const as = (sub: string, groups: string[] = []) => ({ sub, email: `${sub}@example.com`, 'cognito:groups': groups });
const item = { productName: 'Kerala banana chips', quantity: 2, preferredStore: 'Bakers', productUrl: 'https://example.com/chips' };
let n = 0;
const body = (over: Record<string, unknown> = {}) => ({ customerId: 'u1', submissionKey: `key-${++n}-abcdefgh`, items: [item], ...over });

function setup() {
  const t = testDeps();
  const get = () => t.deps;
  const adminApi = createHttpHandler({ name: 'a', router: adminRouter(get), resolveAuth: resolveAdminAuth });
  const customerApi = createHttpHandler({ name: 'c', router: customerRouter(get), resolveAuth: resolveCustomerAuth });
  const create = (payload: unknown, groups = ['SUPPORT'], sub = 'staff-1') => adminApi(event('POST', '/admin/shopping-requests/on-behalf', { claims: as(sub, groups), body: payload }));
  return { ...t, adminApi, customerApi, create };
}
const json = (res: { body: string }) => JSON.parse(res.body);

describe('shopping requests created on behalf of a customer', () => {
  it('creates the request for the chosen customer with the normal reference, status and attribution', async () => {
    const { deps, create } = setup();
    await customer(deps, 'u1');
    const res = await create(body(), ['SUPER_ADMIN']);
    expect(res.statusCode).toBe(201);
    const { request, duplicate } = json(res);
    expect(duplicate).toBe(false);
    expect(request).toMatchObject({ userId: 'u1', status: 'SUBMITTED', requestSource: 'admin_created', createdByStaff: { id: 'staff-1', email: 'staff-1@example.com' } });
    expect(request.requestNumber).toMatch(/^SR-[0-9A-Z]{6}$/);
    expect(request.lockerId).toBeTruthy();
    expect(request.createdAt).toBeTruthy();
    const stored = await deps.repos.shoppingRequests.getOrThrow(request.id, 'Shopping request');
    expect(stored.userId).toBe('u1');
  });

  it('records customer_support for support-only staff, and honours an explicit source', async () => {
    const { deps, create } = setup();
    await customer(deps, 'u1');
    expect(json(await create(body())).request.requestSource).toBe('customer_support');
    expect(json(await create(body({ requestSource: 'admin_created' }))).request.requestSource).toBe('admin_created');
    expect((await create(body({ requestSource: 'customer_portal' }))).statusCode).toBe(400);
  });

  it('supports several products in one request', async () => {
    const { deps, create } = setup();
    await customer(deps, 'u1');
    const res = await create(body({ items: [item, { ...item, productName: 'Mundu', size: 'L', color: 'Cream', maxBudget: { amount: 150000, currency: 'INR' } }] }));
    expect(json(res).request.items).toHaveLength(2);
    expect(json(res).request.items[1]).toMatchObject({ productName: 'Mundu', size: 'L' });
  });

  it('reuses the customer validation rules', async () => {
    const { deps, create } = setup();
    await customer(deps, 'u1');
    const noName = await create(body({ items: [{ productName: '', quantity: 1 }] }));
    expect(noName.statusCode).toBe(400);
    expect(json(noName).error.details.length).toBeGreaterThan(0);
    expect((await create(body({ items: [{ ...item, quantity: 0 }] }))).statusCode).toBe(400);
    expect((await create(body({ items: [{ ...item, productUrl: 'javascript:alert(1)' }] }))).statusCode).toBe(400);
    expect((await create(body({ items: [] }))).statusCode).toBe(400);
    expect((await create(body({ submissionKey: undefined }))).statusCode).toBe(400);
  });

  it('rejects unknown, missing and suspended customers', async () => {
    const { deps, create } = setup();
    await customer(deps, 'u1');
    expect((await create(body({ customerId: 'nobody' }))).statusCode).toBe(400);
    expect((await create(body({ customerId: undefined }))).statusCode).toBe(400);
    const profile = await deps.repos.users.getOrThrow('u1', 'Customer');
    await deps.repos.users.save({ ...profile, status: 'SUSPENDED' });
    expect((await create(body())).statusCode).toBe(403);
    expect((await deps.repos.shoppingRequests.listAllByOwner('u1'))).toHaveLength(0);
  });

  it('is limited to staff with the permission', async () => {
    const { deps, create, customerApi } = setup();
    await customer(deps, 'u1');
    for (const groups of [['OPERATIONS'], ['FINANCE'], ['CONTENT_MANAGER'], []]) expect((await create(body(), groups)).statusCode).toBe(403);
    expect((await create(body(), ['SHOPPING_AGENT'])).statusCode).toBe(201);
    // A customer token cannot reach the admin route, and the customer route ignores any attribution they send.
    const adminApiOnly = await customerApi(event('POST', '/admin/shopping-requests/on-behalf', { claims: as('u1'), body: body() }));
    expect(adminApiOnly.statusCode).toBe(404);
    const own = await customerApi(event('POST', '/me/shopping-requests', { claims: as('u1'), body: { items: [item], requestSource: 'admin_created', createdByStaff: { id: 'x' }, customerId: 'u2' } }));
    expect(own.statusCode).toBe(201);
    expect(json(own).requestSource).toBeUndefined();
    const stored = await deps.repos.shoppingRequests.getOrThrow(json(own).id, 'Shopping request');
    expect(stored).toMatchObject({ userId: 'u1', requestSource: 'customer_portal' });
    expect(stored.createdByStaff).toBeUndefined();
  });

  it('does not create a second request when the same form is submitted twice', async () => {
    const { deps, create } = setup();
    await customer(deps, 'u1');
    const payload = body({ notifyCustomer: true });
    const [a, b] = [await create(payload), await create(payload)];
    expect(json(a).duplicate).toBe(false);
    expect(json(b).duplicate).toBe(true);
    expect(json(b).request.id).toBe(json(a).request.id);
    expect(await deps.repos.shoppingRequests.listAllByOwner('u1')).toHaveLength(1);
    expect(json(b).customerNotified).toBe(false);
    expect((await deps.repos.notifications.listAllByOwner('u1')).filter((x) => x.event === 'SHOPPING_REQUEST_REGISTERED')).toHaveLength(1);
  });

  it('notifies the customer only when asked, using the existing notification and e-mail channel', async () => {
    const { deps, email, create } = setup();
    await customer(deps, 'u1');
    await customer(deps, 'u2');
    const before = email.outbox.length;
    const quiet = json(await create(body({ customerId: 'u1', notifyCustomer: false })));
    expect(quiet.customerNotified).toBe(false);
    expect(email.outbox).toHaveLength(before);
    const loud = json(await create(body({ customerId: 'u2', notifyCustomer: true })));
    expect(loud.customerNotified).toBe(true);
    const mail = email.outbox.at(-1)!;
    expect(mail.to).toBe('u2@example.com');
    expect(mail.subject).toContain(loud.request.requestNumber);
    expect(mail.text).toContain(`/account/shopping-requests/view/?id=${loud.request.id}`);
    const inApp = (await deps.repos.notifications.listAllByOwner('u2')).find((x) => x.event === 'SHOPPING_REQUEST_REGISTERED');
    expect(inApp?.link).toBe(`/account/shopping-requests/view/?id=${loud.request.id}`);
    expect((await deps.repos.notifications.listAllByOwner('u1')).some((x) => x.event === 'SHOPPING_REQUEST_REGISTERED')).toBe(false);
  });

  it('acknowledges a request the customer sends themselves, by e-mail and in the app', async () => {
    const { deps, email, customerApi } = setup();
    await customer(deps, 'u1');
    const res = await customerApi(event('POST', '/me/shopping-requests', { claims: as('u1'), body: { items: [item, { ...item, productName: 'Mundu' }] } }));
    expect(res.statusCode).toBe(201);
    const request = json(res);
    const mail = email.outbox.at(-1)!;
    expect(mail.to).toBe('u1@example.com');
    expect(mail.subject).toBe(`We received your shopping request ${request.requestNumber}`);
    expect(mail.text).toContain('(2 items)');
    expect(mail.text).toContain(`/account/shopping-requests/view/?id=${request.id}`);
    const inApp = (await deps.repos.notifications.listAllByOwner('u1')).filter((x) => x.event === 'SHOPPING_REQUEST_RECEIVED');
    expect(inApp).toHaveLength(1);
    expect(inApp[0]?.link).toBe(`/account/shopping-requests/view/?id=${request.id}`);
  });

  it('does not send the customer acknowledgement for a request staff register', async () => {
    const { deps, create } = setup();
    await customer(deps, 'u1');
    await create(body({ notifyCustomer: true }));
    await create(body({ notifyCustomer: false }));
    expect((await deps.repos.notifications.listAllByOwner('u1')).some((x) => x.event === 'SHOPPING_REQUEST_RECEIVED')).toBe(false);
  });

  it('audits the action with the staff member and customer', async () => {
    const { deps, create } = setup();
    await customer(deps, 'u1');
    const { request } = json(await create(body(), ['SUPER_ADMIN']));
    const entries = await deps.repos.audit.forEntity('SHOPPING_REQUEST', request.id);
    const entry = entries.find((a) => a.action === 'shopping_request.created_on_behalf')!;
    expect(entry).toMatchObject({ actorId: 'staff-1', actorType: 'ADMIN', subjectUserId: 'u1', newValue: { requestNumber: request.requestNumber, requestSource: 'admin_created', customerId: 'u1' } });
  });

  it('shows the request in the admin list, the admin detail and the customer history; the customer sees no internal fields', async () => {
    const { deps, create, adminApi, customerApi } = setup();
    await customer(deps, 'u1');
    await customer(deps, 'u2');
    const { request } = json(await create(body()));
    const ops = as('ops', ['OPERATIONS']);

    const list = json(await adminApi(event('GET', '/admin/shopping-requests', { claims: ops, query: { status: 'SUBMITTED' } })));
    expect(list.items.map((r: { id: string }) => r.id)).toContain(request.id);

    const detail = json(await adminApi(event('GET', `/admin/shopping-requests/${request.id}`, { claims: ops })));
    expect(detail).toMatchObject({ requestSource: 'customer_support', createdByStaff: { id: 'staff-1' }, customer: { userId: 'u1' } });

    const mine = json(await customerApi(event('GET', '/me/shopping-requests', { claims: as('u1') })));
    expect(mine.items.map((r: { id: string }) => r.id)).toEqual([request.id]);
    const one = json(await customerApi(event('GET', `/me/shopping-requests/${request.id}`, { claims: as('u1') })));
    for (const r of [mine.items[0], one]) {
      expect(r.requestNumber).toBe(request.requestNumber);
      expect(r).not.toHaveProperty('requestSource');
      expect(r).not.toHaveProperty('createdByStaff');
      expect(r).not.toHaveProperty('submissionKey');
    }
    // Another customer can neither see nor cancel it.
    expect((await customerApi(event('GET', `/me/shopping-requests/${request.id}`, { claims: as('u2') }))).statusCode).toBe(404);
    expect((await customerApi(event('POST', `/me/shopping-requests/${request.id}/cancel`, { claims: as('u2') }))).statusCode).toBe(404);
    // The customer can cancel it like any other request, without the internal fields coming back.
    const cancelled = json(await customerApi(event('POST', `/me/shopping-requests/${request.id}/cancel`, { claims: as('u1') })));
    expect(cancelled.status).toBe('CANCELLED');
    expect(cancelled).not.toHaveProperty('createdByStaff');
  });

  it('requests created by customers keep working and are marked customer_portal', async () => {
    const { deps, customerApi, adminApi } = setup();
    await customer(deps, 'u1');
    const res = await customerApi(event('POST', '/me/shopping-requests', { claims: as('u1'), body: { items: [item] } }));
    expect(res.statusCode).toBe(201);
    expect(json(res)).toMatchObject({ status: 'SUBMITTED', userId: 'u1' });
    const detail = json(await adminApi(event('GET', `/admin/shopping-requests/${json(res).id}`, { claims: as('ops', ['OPERATIONS']) })));
    expect(detail.requestSource).toBe('customer_portal');
    expect(detail.createdByStaff).toBeUndefined();
  });

  it('lets staff upload reference images for the customer only, and only existing active customers', async () => {
    const { deps, adminApi } = setup();
    await customer(deps, 'u1');
    const png = { contentType: 'image/png', contentLength: 1000 };
    const ok = await adminApi(event('POST', '/admin/customers/u1/uploads/reference-image', { claims: as('s', ['SUPPORT']), body: png }));
    expect(ok.statusCode).toBe(200);
    expect(json(ok).key).toMatch(/^customers\/u1\/references\//);
    expect((await adminApi(event('POST', '/admin/customers/ghost/uploads/reference-image', { claims: as('s', ['SUPPORT']), body: png }))).statusCode).toBeGreaterThanOrEqual(400);
    expect((await adminApi(event('POST', '/admin/customers/u1/uploads/reference-image', { claims: as('s', ['FINANCE']), body: png }))).statusCode).toBe(403);
  });

  it("refuses reference images that belong to another customer", async () => {
    const { deps, create } = setup();
    await customer(deps, 'u1');
    const res = await create(body({ items: [{ ...item, referenceImageKeys: ['customers/u2/references/x.png'] }] }));
    expect(res.statusCode).toBe(400);
    expect(await deps.repos.shoppingRequests.listAllByOwner('u1')).toHaveLength(0);
  });

  it('finds customers by name, e-mail, locker ID and phone number', async () => {
    const { deps } = setup();
    const a = await customer(deps, 'u1');
    await deps.repos.users.save({ ...a, phone: '+91 98765-43210' });
    await customer(deps, 'u2');
    const ids = async (q: string) => (await searchCustomers(deps, { q })).items.map((u) => u.userId);
    expect(await ids('Customer u1')).toEqual(['u1']);
    expect(await ids('u1@example.com')).toEqual(['u1']);
    expect(await ids(a.lockerId!)).toEqual(['u1']);
    expect(await ids('9876543210')).toEqual(['u1']);
    expect(await ids('+91 98765 43210')).toEqual(['u1']);
    expect(await ids('123')).toEqual([]);
  });
});
