import { describe, expect, it } from 'vitest';
import { adminRouter } from '../api/admin-routes';
import { customerRouter } from '../api/customer-routes';
import { publicRouter } from '../api/public-routes';
import { resolveAdminAuth, resolveAnonymous, resolveCustomerAuth } from '../auth/context';
import { createHttpHandler } from '../lib/http';
import { customer, event, testDeps } from './helpers';

function handlers() {
  const t = testDeps();
  const get = () => t.deps;
  return {
    ...t,
    customerApi: createHttpHandler({ name: 'c', router: customerRouter(get), resolveAuth: resolveCustomerAuth }),
    adminApi: createHttpHandler({ name: 'a', router: adminRouter(get), resolveAuth: resolveAdminAuth }),
    publicApi: createHttpHandler({ name: 'p', router: publicRouter(get), resolveAuth: resolveAnonymous }),
  };
}

const as = (sub: string, groups: string[] = []) => ({ sub, email: `${sub}@example.com`, 'cognito:groups': groups });

describe('HTTP layer', () => {
  it('returns security headers and structured errors', async () => {
    const { customerApi } = handlers();
    const res = await customerApi(event('GET', '/me'));
    expect(res.statusCode).toBe(401);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(JSON.parse(res.body)).toEqual({ error: expect.objectContaining({ code: 'UNAUTHORIZED' }) });
  });

  it('rejects malformed JSON and unknown routes', async () => {
    const { customerApi } = handlers();
    const bad = await customerApi({ ...event('POST', '/me/packages', { claims: as('u1') }), body: '{nope' });
    expect(bad.statusCode).toBe(400);
    expect((await customerApi(event('GET', '/nope', { claims: as('u1') }))).statusCode).toBe(404);
  });

  it('validates input with field-level details', async () => {
    const { deps, customerApi } = handlers();
    await customer(deps, 'u1');
    const res = await customerApi(event('POST', '/me/shopping-requests', { claims: as('u1'), body: { items: [{ productName: '', quantity: 0 }] } }));
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error.details.length).toBeGreaterThan(0);
  });

  it('blocks suspended customers from mutations', async () => {
    const { deps, customerApi, adminApi } = handlers();
    await customer(deps, 'u1');
    const sus = await adminApi(event('POST', '/admin/customers/u1/suspend', { claims: as('a', ['SUPPORT']), body: { reason: 'fraud check' } }));
    expect(sus.statusCode).toBe(403); // SUPPORT lacks customers:write
    await adminApi(event('POST', '/admin/customers/u1/suspend', { claims: as('a', ['SUPER_ADMIN']), body: { reason: 'fraud check' } }));
    const res = await customerApi(event('POST', '/me/packages', { claims: as('u1'), body: { seller: 'x', productDescription: 'y' } }));
    expect(res.statusCode).toBe(403);
  });
});

describe('payment webhooks', () => {
  it('accepts the Razorpay webhook without a user token but rejects unsigned deliveries', async () => {
    const { publicApi, customerApi } = handlers();
    const res = await publicApi(event('POST', '/public/webhooks/razorpay', { body: { event: 'payment.captured' } }));
    expect(res.statusCode).toBe(401);
    expect((await customerApi(event('POST', '/me/payments/x/razorpay/confirm', { body: {} }))).statusCode).toBe(401);
  });
});

describe('RBAC matrix (API-level)', () => {
  const cases: [string, string, string, number][] = [
    ['SUPPORT', 'PUT', '/admin/config', 403],
    ['CONTENT_MANAGER', 'GET', '/admin/customers', 403],
    ['SHOPPING_AGENT', 'POST', '/admin/refunds', 403],
    ['OPERATIONS', 'GET', '/admin/payments', 403],
    ['FINANCE', 'GET', '/admin/payments', 200],
    ['OPERATIONS', 'GET', '/admin/locker-items', 200],
    ['CONTENT_MANAGER', 'GET', '/admin/content', 200],
    ['SUPER_ADMIN', 'GET', '/admin/audit', 200],
    ['SUPER_ADMIN', 'GET', '/admin/staff', 200],
    ['SUPPORT', 'POST', '/admin/config/exchange-rates/refresh', 403],
    ['FINANCE', 'POST', '/admin/config/exchange-rates/refresh', 403],
    ['OPERATIONS', 'GET', '/admin/staff', 403],
    ['FINANCE', 'POST', '/admin/staff', 403],
    ['SUPPORT', 'POST', '/admin/staff/x/disable', 403],
  ];
  it.each(cases)('%s %s %s → %i', async (role, method, path, status) => {
    const { adminApi } = handlers();
    const res = await adminApi(event(method, path, { claims: as('admin', [role]), body: method === 'GET' ? undefined : { expectedVersion: 0 } }));
    expect(res.statusCode).toBe(status);
  });

  it('customers can never call admin routes', async () => {
    const { adminApi } = handlers();
    expect((await adminApi(event('GET', '/admin/dashboard', { claims: as('u1') }))).statusCode).toBe(403);
  });
});

describe('public API', () => {
  it('serves config without internal settings', async () => {
    const { publicApi } = handlers();
    const res = await publicApi(event('GET', '/public/config'));
    const body = JSON.parse(res.body);
    expect(res.statusCode).toBe(200);
    expect(body).not.toHaveProperty('notificationTemplates');
    expect(body).not.toHaveProperty('warehouse');
    expect(body.countries.length).toBeGreaterThan(5);
  });

  it('accepts contact messages and rejects honeypot submissions', async () => {
    const { publicApi } = handlers();
    const ok = await publicApi(event('POST', '/public/contact', { body: { name: 'A', email: 'a@example.com', subject: 'Hi', message: 'Hello' } }));
    expect(ok.statusCode).toBe(201);
    const bot = await publicApi(event('POST', '/public/contact', { body: { name: 'A', email: 'a@example.com', subject: 'Hi', message: 'Hello', website: 'spam' } }));
    expect(bot.statusCode).toBe(400);
  });
});
