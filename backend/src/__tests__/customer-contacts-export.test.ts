import { describe, expect, it } from 'vitest';
import { customerContactsCsv, hasPermission } from '@rootslocker/shared';
import { adminRouter } from '../api/admin-routes';
import { resolveAdminAuth } from '../auth/context';
import { createHttpHandler } from '../lib/http';
import { exportCustomerContacts } from '../services/admin-customers';
import { ADMIN, customer, event, testDeps } from './helpers';

const HEAD = 'CONTACT ID,EMAIL,FIRSTNAME,LASTNAME,SMS,LANDLINE_NUMBER,WHATSAPP';
const staff = (group: string) => ({ claims: { sub: `${group}-1`, email: `${group.toLowerCase()}@test`, 'cognito:groups': [group] } });

describe('customer contacts CSV', () => {
  it('uses the exact columns, splits the name, compacts the phone and leaves missing fields empty', () => {
    expect(customerContactsCsv([
      { email: 'anil@example.com', fullName: ' Anil  K P ', phone: '+91 98765-43210' },
      { email: 'madonna@example.com', fullName: 'Madonna', whatsappNumber: '+81 90-1234-5678' },
    ])).toBe(`${HEAD}\r\n,anil@example.com,Anil,K P,+919876543210,,\r\n,madonna@example.com,Madonna,,,,+819012345678\r\n`);
  });

  it('quotes commas and quotes, and drops a leading formula character from names', () => {
    const [, a, b] = customerContactsCsv([
      { email: 'a@example.com', fullName: 'Ann "Annie" Lee, Jr' },
      { email: 'b@example.com', fullName: '=HYPERLINK("x") @SUM(1)' },
    ]).split('\r\n');
    expect(a).toBe(',a@example.com,Ann,"""Annie"" Lee, Jr",,,');
    expect(b).toBe(',b@example.com,"HYPERLINK(""x"")",SUM(1),,,');
  });
});

describe('downloading customer contacts', () => {
  it('is for super admins only, through the admin API', async () => {
    for (const role of ['OPERATIONS', 'SUPPORT', 'FINANCE', 'SHOPPING_AGENT', 'CONTENT_MANAGER', 'AUDITOR']) expect(hasPermission([role], 'customers:export')).toBe(false);
    const { deps } = testDeps();
    await customer(deps, 'u1');
    const handler = createHttpHandler({ name: 'a', router: adminRouter(() => deps), resolveAuth: resolveAdminAuth });
    expect((await handler(event('GET', '/admin/customers/export', staff('SUPPORT')))).statusCode).toBe(403);
    const res = await handler(event('GET', '/admin/customers/export', staff('SUPER_ADMIN')));
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body!)).toMatchObject({ count: 1, csv: expect.stringContaining('u1@example.com') });
  });

  it('covers every page of customers, uses the billing phone when the profile has none, skips deactivated accounts and is audited', async () => {
    const { deps } = testDeps();
    for (let i = 0; i < 205; i++) await customer(deps, `u${i}`, 'JP', 'JPY', i === 0);
    const gone = await deps.repos.users.getOrThrow('u7', 'Customer');
    await deps.repos.users.save({ ...gone, status: 'DEACTIVATED' });

    const { count, csv } = await exportCustomerContacts(deps, ADMIN);
    const rows = csv.trimEnd().split('\r\n').slice(1);
    expect(count).toBe(204);
    expect(new Set(rows).size).toBe(204);
    expect(rows).toContain(',u0@example.com,Customer,u0,+000000000000,,');
    expect(csv).not.toContain('u7@example.com');

    const entry = (await deps.repos.audit.recent({ limit: 1000 })).items.find((a) => a.action === 'customer.contacts_exported');
    expect(entry).toMatchObject({ actorId: ADMIN.id, newValue: { count: 204 } });
    expect(JSON.stringify(entry)).not.toContain('@example.com');
  });
});
