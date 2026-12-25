import { describe, expect, it } from 'vitest';
import { hasPermission } from '@rootslocker/shared';
import { adminRouter } from '../api/admin-routes';
import { resolveAdminAuth } from '../auth/context';
import { createHttpHandler } from '../lib/http';
import { adminCreateAddress, adminDeleteAddress, adminUpdateAddress, adminUpdateCustomerProfile, getCustomer360, searchCustomers } from '../services/admin-customers';
import { updateProfile } from '../services/profile';
import { ADMIN, customer, event, testDeps } from './helpers';

const staff = (group: string) => ({ claims: { sub: `${group}-1`, email: `${group.toLowerCase()}@test`, 'cognito:groups': [group] } });

describe('staff editing a customer profile', () => {
  it('gives the permission to super admin, support and operations only', () => {
    for (const role of ['SUPER_ADMIN', 'SUPPORT', 'OPERATIONS']) expect(hasPermission([role], 'customers:edit_profile')).toBe(true);
    for (const role of ['FINANCE', 'SHOPPING_AGENT', 'CONTENT_MANAGER', 'AUDITOR']) expect(hasPermission([role], 'customers:edit_profile')).toBe(false);
  });

  it('lets support change the details through the admin API, and refuses finance', async () => {
    const { deps } = testDeps();
    await customer(deps, 'u1');
    const handler = createHttpHandler({ name: 'a', router: adminRouter(() => deps), resolveAuth: resolveAdminAuth });
    const body = { fullName: 'Corrected Name', phone: '+91 98765 43210', reason: 'Customer asked on ticket 12' };

    const finance = await handler(event('PATCH', '/admin/customers/u1/profile', { body, ...staff('FINANCE') }));
    expect(finance.statusCode).toBe(403);

    const support = await handler(event('PATCH', '/admin/customers/u1/profile', { body, ...staff('SUPPORT') }));
    expect(support.statusCode).toBe(200);
    const saved = await deps.repos.users.get('u1');
    expect(saved).toMatchObject({ fullName: 'Corrected Name', phone: '+91 98765 43210' });

    const trail = await deps.repos.audit.forUser('u1');
    const entry = trail.find((a) => a.action === 'customer.profile.updated_by_staff');
    expect(JSON.stringify(entry)).toContain('Customer asked on ticket 12');
  });

  it('can change a name that the customer cannot, because an ID is being checked', async () => {
    const { deps } = testDeps();
    const p = await customer(deps, 'u1');
    await deps.repos.users.save({ ...p, identityVerification: { verificationId: 'v1', status: 'VERIFIED', documentType: 'PAN', updatedAt: p.createdAt } as never });
    await expect(updateProfile(deps, 'u1', { fullName: 'Someone Else' }, { type: 'CUSTOMER', id: 'u1' })).rejects.toThrow(/cannot be changed/);
    const saved = await adminUpdateCustomerProfile(deps, 'u1', { fullName: 'Name As On PAN', reason: 'Typo, matches the PAN' }, ADMIN);
    expect(saved.fullName).toBe('Name As On PAN');
    expect(saved.identityVerification?.status).toBe('VERIFIED');
  });

  it('needs a reason and a valid phone, and works on a suspended account', async () => {
    const { deps } = testDeps();
    const p = await customer(deps, 'u1');
    await expect(adminUpdateCustomerProfile(deps, 'u1', { fullName: 'X' }, ADMIN)).rejects.toThrow(/invalid/);
    await expect(adminUpdateCustomerProfile(deps, 'u1', { phone: '12345', postalCode: '106-0032', reason: 'r' }, ADMIN)).rejects.toThrow(/invalid/);
    await expect(adminUpdateCustomerProfile(deps, 'u1', { country: 'ZZ', reason: 'r' }, ADMIN)).rejects.toThrow(/Unsupported country/);
    await deps.repos.users.save({ ...p, status: 'SUSPENDED' });
    const saved = await adminUpdateCustomerProfile(deps, 'u1', { preferredCurrency: 'USD', reason: 'Asked by phone' }, ADMIN);
    expect(saved.preferredCurrency).toBe('USD');
    expect(saved.status).toBe('SUSPENDED');
  });
});

describe('the optional WhatsApp number', () => {
  const SELF = { type: 'CUSTOMER', id: 'u1' } as const;

  it('stays absent until given, survives other edits, and can be cleared by the customer', async () => {
    const { deps } = testDeps();
    await customer(deps, 'u1');
    expect((await updateProfile(deps, 'u1', { fullName: 'New Name', whatsappNumber: '' }, SELF)).whatsappNumber).toBeUndefined();
    await expect(updateProfile(deps, 'u1', { whatsappNumber: '98765 43210' }, SELF)).rejects.toThrow(/invalid/);
    await updateProfile(deps, 'u1', { whatsappNumber: '+91 98765 43210' }, SELF);
    expect((await updateProfile(deps, 'u1', { fullName: 'Other Name' }, SELF)).whatsappNumber).toBe('+91 98765 43210');
    await updateProfile(deps, 'u1', { whatsappNumber: '' }, SELF);
    expect((await deps.repos.users.get('u1'))?.whatsappNumber).toBeUndefined();
  });

  it('can be set and cleared by staff with an audited reason, and an empty value on an empty field changes nothing', async () => {
    const { deps } = testDeps();
    const p = await customer(deps, 'u1');
    expect((await adminUpdateCustomerProfile(deps, 'u1', { whatsappNumber: '', reason: 'r' }, ADMIN)).version).toBe(p.version);
    expect((await adminUpdateCustomerProfile(deps, 'u1', { whatsappNumber: '+81 90 1234 5678', reason: 'Told us in chat' }, ADMIN)).whatsappNumber).toBe('+81 90 1234 5678');
    expect((await adminUpdateCustomerProfile(deps, 'u1', { fullName: 'Kept', reason: 'r' }, ADMIN)).whatsappNumber).toBe('+81 90 1234 5678');
    expect((await adminUpdateCustomerProfile(deps, 'u1', { whatsappNumber: '', reason: 'r' }, ADMIN)).whatsappNumber).toBeUndefined();
    const entry = (await deps.repos.audit.forUser('u1')).find((a) => JSON.stringify(a.newValue).includes('Told us in chat'));
    expect(entry?.newValue).toMatchObject({ whatsappNumber: '+81 90 1234 5678' });
  });
});

describe('staff editing a customer address', () => {
  const addr = { type: 'SHIPPING', name: 'Customer u1', line1: '1-2-3 Sample', city: 'Tokyo', postalCode: '106-0032', country: 'JP', phone: '+81 90 1234 5678' };

  it('lets support add, correct and delete an address through the admin API, and refuses finance', async () => {
    const { deps } = testDeps();
    await customer(deps, 'u1');
    const handler = createHttpHandler({ name: 'a', router: adminRouter(() => deps), resolveAuth: resolveAdminAuth });

    const denied = await handler(event('POST', '/admin/customers/u1/addresses', { body: { ...addr, reason: 'r' }, ...staff('FINANCE') }));
    expect(denied.statusCode).toBe(403);

    const created = await handler(event('POST', '/admin/customers/u1/addresses', { body: { ...addr, reason: 'Customer phoned in' }, ...staff('SUPPORT') }));
    expect(created.statusCode).toBe(201);
    const id = JSON.parse(created.body!).id as string;

    const updated = await handler(event('PATCH', `/admin/customers/u1/addresses/${id}`, { body: { line1: '4-5-6 Corrected', reason: 'Typo in street' }, ...staff('SUPPORT') }));
    expect(updated.statusCode).toBe(200);
    expect((await deps.repos.addresses.get(id))?.line1).toBe('4-5-6 Corrected');

    const removed = await handler(event('POST', `/admin/customers/u1/addresses/${id}/delete`, { body: { reason: 'Moved away' }, ...staff('OPERATIONS') }));
    expect(removed.statusCode).toBe(200);
    expect(await deps.repos.addresses.get(id)).toBeUndefined();

    const actions = (await deps.repos.audit.forUser('u1')).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['customer.address.added_by_staff', 'customer.address.updated_by_staff', 'customer.address.deleted_by_staff']));
    expect(JSON.stringify(await deps.repos.audit.forUser('u1'))).toContain('Typo in street');
  });

  it('keeps the customer rules: a reason, one billing address that cannot be deleted, a valid phone and postal code', async () => {
    const { deps } = testDeps();
    await customer(deps, 'u1');
    await expect(adminCreateAddress(deps, 'u1', addr, ADMIN)).rejects.toThrow(/invalid/);
    await expect(adminCreateAddress(deps, 'u1', { ...addr, type: 'BILLING', reason: 'r' }, ADMIN)).rejects.toThrow(/already have a billing address/);
    await expect(adminDeleteAddress(deps, 'u1', 'bill-u1', { reason: 'r' }, ADMIN)).rejects.toThrow(/needed for your invoices/);
    await expect(adminUpdateAddress(deps, 'u1', 'bill-u1', { phone: '12345', postalCode: '106-0032', reason: 'r' }, ADMIN)).rejects.toThrow(/invalid/);
    await expect(adminUpdateAddress(deps, 'u1', 'bill-u1', { postalCode: 'abc', reason: 'r' }, ADMIN)).rejects.toThrow(/Invalid/);
    const saved = await adminUpdateAddress(deps, 'u1', 'bill-u1', { phone: '+81 80 1111 2222', postalCode: '106-0032', reason: 'New number' }, ADMIN);
    expect(saved.phone).toBe('+81 80 1111 2222');
    // Another customer's address can't be reached through this customer.
    await customer(deps, 'u2');
    await expect(adminUpdateAddress(deps, 'u1', 'bill-u2', { line1: 'x', reason: 'r' }, ADMIN)).rejects.toThrow();
  });

  it('shows the billing phone for an older account that has no phone on its profile', async () => {
    const { deps } = testDeps();
    await customer(deps, 'u1');
    expect((await deps.repos.users.get('u1'))?.phone).toBeUndefined();
    const page = await searchCustomers(deps, {});
    expect(page.items.find((u) => u.userId === 'u1')?.phone).toBe('+00 0000000000');
    // Display only: the profile itself is not changed.
    expect((await deps.repos.users.get('u1'))?.phone).toBeUndefined();
    expect((await getCustomer360(deps, 'u1')).addresses[0]?.phone).toBe('+00 0000000000');
  });
});
