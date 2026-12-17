import { describe, expect, it } from 'vitest';
import { AdminDisableUserCommand, AdminEnableUserCommand, AdminUserGlobalSignOutCommand, UserNotFoundException } from '@aws-sdk/client-cognito-identity-provider';
import { hasPermission } from '@rootslocker/shared';
import { adminRouter } from '../api/admin-routes';
import { customerRouter } from '../api/customer-routes';
import { resolveAdminAuth, resolveCustomerAuth } from '../auth/context';
import { CognitoCustomerIdentity, MemoryCustomerIdentity } from '../integrations/customer-identity';
import { createHttpHandler } from '../lib/http';
import { adminDeactivateCustomer, adminReactivateCustomer, deactivateOwnAccount } from '../services/account-deactivation';
import { setCustomerStatus } from '../services/admin-customers';
import { receivePackage } from '../services/locker';
import { ADMIN, customer, event, testDeps } from './helpers';

const CUSTOMER = { type: 'CUSTOMER' as const, id: 'u1', email: 'u1@example.com' };
const as = (sub: string, groups: string[] = []) => ({ sub, email: `${sub}@example.com`, 'cognito:groups': groups });
const json = (res: { body: string }) => JSON.parse(res.body);

async function setup() {
  const identity = new MemoryCustomerIdentity();
  const t = testDeps(undefined, { identity });
  const get = () => t.deps;
  const adminApi = createHttpHandler({ name: 'a', router: adminRouter(get), resolveAuth: resolveAdminAuth });
  const customerApi = createHttpHandler({ name: 'c', router: customerRouter(get), resolveAuth: resolveCustomerAuth });
  const u = await customer(t.deps, 'u1');
  await identity.create({ email: 'u1@example.com', password: 'Abcdefghij1!', fullName: 'Customer u1', country: 'JP', currency: 'JPY' });
  const parcel = () => receivePackage(t.deps, { lockerId: u.lockerId, noPhotosReason: 'test fixture', productName: 'Saree', weightGrams: 800, condition: 'GOOD' }, ADMIN);
  return { ...t, identity, adminApi, customerApi, u, parcel };
}

describe('customer account deactivation', () => {
  it('gives the permission to super admin, operations and support only', () => {
    for (const role of ['SUPER_ADMIN', 'OPERATIONS', 'SUPPORT']) expect(hasPermission([role], 'customers:deactivate')).toBe(true);
    for (const role of ['FINANCE', 'SHOPPING_AGENT', 'CONTENT_MANAGER', 'AUDITOR', 'PAYROLL_VIEWER']) expect(hasPermission([role], 'customers:deactivate')).toBe(false);
  });

  it('lets a customer with nothing open deactivate their own account, keeping their data', async () => {
    const { deps, identity, customerApi, email, u } = await setup();
    const res = await customerApi(event('POST', '/me/deactivate', { claims: as('u1'), body: { confirm: 'DEACTIVATE', reason: 'Moving back to India' } }));
    expect(res.statusCode).toBe(200);
    const p = await deps.repos.users.get('u1');
    expect(p).toMatchObject({ status: 'DEACTIVATED', deactivation: { by: 'CUSTOMER', reason: 'Moving back to India' } });
    expect((await deps.repos.lockers.get(u.lockerId!))!.status).toBe('CLOSED');
    expect(identity.accounts.get('u1@example.com')!.disabled).toBe(true);
    expect(await deps.repos.addresses.listAllByOwner('u1')).toHaveLength(1);
    expect((await deps.repos.audit.forUser('u1')).map((a) => a.action)).toContain('customer.deactivated');
    expect(email.outbox.filter((m) => m.to === 'u1@example.com').pop()!.subject).toMatch(/deactivated/);
  });

  it('needs the typed confirmation', async () => {
    const { deps } = await setup();
    await expect(deactivateOwnAccount(deps, 'u1', { confirm: 'yes' }, CUSTOMER)).rejects.toThrow(/invalid/i);
    expect((await deps.repos.users.get('u1'))!.status).toBe('ACTIVE');
  });

  it('refuses a customer while a package is in the locker, and lists it', async () => {
    const { deps, customerApi, identity, parcel } = await setup();
    await parcel();
    const check = json(await customerApi(event('GET', '/me/deactivation', { claims: as('u1') })));
    expect(check.openItems).toEqual([expect.objectContaining({ kind: 'PACKAGE', label: 'Saree', status: 'STORED' })]);
    const res = await customerApi(event('POST', '/me/deactivate', { claims: as('u1'), body: { confirm: 'DEACTIVATE' } }));
    expect(res.statusCode).toBe(409);
    expect(json(res).error?.code ?? json(res).code).toBe('ACCOUNT_HAS_OPEN_ITEMS');
    expect((await deps.repos.users.get('u1'))!.status).toBe('ACTIVE');
    expect(identity.accounts.get('u1@example.com')!.disabled).toBeFalsy();
  });

  it('refuses every customer route once deactivated, reads included', async () => {
    const { deps, customerApi } = await setup();
    await deactivateOwnAccount(deps, 'u1', { confirm: 'DEACTIVATE' }, CUSTOMER);
    for (const [method, path] of [['GET', '/me'], ['GET', '/me/locker'], ['PATCH', '/me']] as const) {
      const res = await customerApi(event(method, path, { claims: as('u1'), body: method === 'PATCH' ? { fullName: 'X' } : undefined }));
      expect(res.statusCode).toBe(403);
      expect(res.body).toContain('ACCOUNT_DEACTIVATED');
    }
  });

  it('lets staff deactivate with open items only after acknowledging them', async () => {
    const { deps, adminApi, parcel } = await setup();
    await parcel();
    const ops = as('ops-1', ['OPERATIONS']);
    expect((await adminApi(event('POST', '/admin/customers/u1/deactivate', { claims: ops, body: { reason: 'Customer asked by phone' } }))).statusCode).toBe(409);
    const res = await adminApi(event('POST', '/admin/customers/u1/deactivate', { claims: ops, body: { reason: 'Customer asked by phone', acknowledgeOpenItems: true } }));
    expect(res.statusCode).toBe(200);
    expect(json(res)).toMatchObject({ status: 'DEACTIVATED', deactivation: { by: 'STAFF', staffId: 'ops-1', reason: 'Customer asked by phone' } });
    const trail = await deps.repos.audit.forUser('u1');
    expect(JSON.stringify(trail.find((a) => a.action === 'customer.deactivated'))).toContain('Saree');
  });

  it('needs a reason from staff and refuses roles without the permission', async () => {
    const { adminApi } = await setup();
    expect((await adminApi(event('POST', '/admin/customers/u1/deactivate', { claims: as('ops-1', ['OPERATIONS']), body: {} }))).statusCode).toBe(400);
    expect((await adminApi(event('POST', '/admin/customers/u1/deactivate', { claims: as('fin-1', ['FINANCE']), body: { reason: 'x' } }))).statusCode).toBe(403);
  });

  it('stops the warehouse receiving parcels for a deactivated locker', async () => {
    const { deps, parcel } = await setup();
    await adminDeactivateCustomer(deps, 'u1', { reason: 'Closed' }, ADMIN);
    await expect(parcel()).rejects.toThrow(/deactivated/);
  });

  it('lets staff reactivate: sign-in back on, locker open, customer emailed', async () => {
    const { deps, identity, email, u, customerApi } = await setup();
    await deactivateOwnAccount(deps, 'u1', { confirm: 'DEACTIVATE' }, CUSTOMER);
    await expect(setCustomerStatus(deps, 'u1', 'ACTIVE', { reason: 'x' }, ADMIN)).rejects.toThrow(/Reactivate account/);
    const saved = await adminReactivateCustomer(deps, 'u1', { reason: 'Customer is back' }, ADMIN);
    expect(saved.status).toBe('ACTIVE');
    expect(saved.deactivation).toBeUndefined();
    expect((await deps.repos.lockers.get(u.lockerId!))!.status).toBe('ACTIVE');
    expect(identity.accounts.get('u1@example.com')!.disabled).toBe(false);
    expect(email.outbox.filter((m) => m.to === 'u1@example.com').pop()!.subject).toMatch(/active again/);
    expect((await customerApi(event('GET', '/me', { claims: as('u1') }))).statusCode).toBe(200);
    await expect(adminReactivateCustomer(deps, 'u1', { reason: 'again' }, ADMIN)).rejects.toThrow(/not deactivated/);
  });

  it('does not let a suspended customer deactivate themselves', async () => {
    const { deps } = await setup();
    await setCustomerStatus(deps, 'u1', 'SUSPENDED', { reason: 'Review' }, ADMIN);
    await expect(deactivateOwnAccount(deps, 'u1', { confirm: 'DEACTIVATE' }, CUSTOMER)).rejects.toThrow(/suspended/);
  });

  it('leaves nothing changed when Cognito cannot be reached', async () => {
    const { deps, identity } = await setup();
    identity.disable = async () => { throw new Error('cognito down'); };
    await expect(deactivateOwnAccount(deps, 'u1', { confirm: 'DEACTIVATE' }, CUSTOMER)).rejects.toThrow(/cognito down/);
    expect((await deps.repos.users.get('u1'))!.status).toBe('ACTIVE');
  });
});

describe('Cognito customer accounts: disable and enable', () => {
  it('disables and signs out, enables, and ignores a missing account', async () => {
    const sent: unknown[] = [];
    const client = { send: async (cmd: unknown) => { sent.push(cmd); return {}; } };
    const id = new CognitoCustomerIdentity('pool', client as never);
    await id.disable('a@x.com');
    await id.enable('a@x.com');
    expect(sent.map((c) => (c as object).constructor)).toEqual([AdminDisableUserCommand, AdminUserGlobalSignOutCommand, AdminEnableUserCommand]);
    const missing = new CognitoCustomerIdentity('pool', { send: async () => { throw new UserNotFoundException({ message: 'no', $metadata: {} }); } } as never);
    await expect(missing.disable('b@x.com')).resolves.toBeUndefined();
  });
});
