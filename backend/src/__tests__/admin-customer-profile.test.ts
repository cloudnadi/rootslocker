import { describe, expect, it } from 'vitest';
import { hasPermission } from '@rootslocker/shared';
import { adminRouter } from '../api/admin-routes';
import { resolveAdminAuth } from '../auth/context';
import { createHttpHandler } from '../lib/http';
import { adminUpdateCustomerProfile } from '../services/admin-customers';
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
    await expect(adminUpdateCustomerProfile(deps, 'u1', { phone: '12345', reason: 'r' }, ADMIN)).rejects.toThrow(/invalid/);
    await expect(adminUpdateCustomerProfile(deps, 'u1', { country: 'ZZ', reason: 'r' }, ADMIN)).rejects.toThrow(/Unsupported country/);
    await deps.repos.users.save({ ...p, status: 'SUSPENDED' });
    const saved = await adminUpdateCustomerProfile(deps, 'u1', { preferredCurrency: 'USD', reason: 'Asked by phone' }, ADMIN);
    expect(saved.preferredCurrency).toBe('USD');
    expect(saved.status).toBe('SUSPENDED');
  });
});
