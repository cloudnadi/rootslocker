import { describe, expect, it } from 'vitest';
import { PERMISSIONS, ROLE_PERMISSIONS, hasPermission, permissionsForRoles } from '@rootslocker/shared';
import { adminRouter } from '../api/admin-routes';
import { resolveAdminAuth } from '../auth/context';
import { createHttpHandler } from '../lib/http';
import { customer, event, testDeps } from './helpers';

/** An external CA gets a view-only login: they can look at the books and the trail behind them, and change nothing. */
function world() {
  const t = testDeps('2026-11-30T12:00:00.000Z');
  const api = createHttpHandler({ name: 'a', router: adminRouter(() => t.deps), resolveAuth: resolveAdminAuth });
  const call = async (groups: string[], method: string, path: string, body?: unknown, sub = 'person') => {
    const [p, qs = ''] = path.split('?');
    const res = await api(event(method, p!, { claims: { sub, email: `${sub}@example.com`, 'cognito:groups': groups }, body, query: Object.fromEntries(new URLSearchParams(qs)) }));
    return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : undefined };
  };
  return { ...t, call };
}

describe('AUDITOR role', () => {
  it('holds exactly the view-only permissions, so nothing writable can slip in unnoticed', () => {
    expect([...ROLE_PERMISSIONS.AUDITOR].sort()).toEqual(['audit:read', 'claims:view', 'config:read', 'dashboard:read', 'expenses:view', 'overheads:view', 'payments:read', 'reports:finance'].sort());
    expect([...ROLE_PERMISSIONS.PAYROLL_VIEWER]).toEqual(['payroll:view']);
    // No way to create, change, approve, pay, void or manage, and no staff or customer data
    const forbidden = PERMISSIONS.filter((p) => /:(write|manage|review|submit|adjust|adjust_large|create_on_behalf|close|reopen)$/.test(p) || p.startsWith('customers:') || p.startsWith('staff:'));
    for (const p of forbidden) expect(hasPermission(['AUDITOR', 'PAYROLL_VIEWER'], p)).toBe(false);
  });

  it('keeps Finance able to do everything it could before', () => {
    for (const p of ['expenses:view', 'expenses:manage', 'overheads:view', 'overheads:manage', 'claims:view', 'claims:review', 'payroll:view', 'payroll:manage', 'reports:finance'] as const) {
      expect(hasPermission(['FINANCE'], p)).toBe(true);
      expect(hasPermission(['SUPER_ADMIN'], p)).toBe(true);
    }
    for (const role of ['OPERATIONS', 'SHOPPING_AGENT', 'SUPPORT', 'CONTENT_MANAGER']) {
      for (const p of ['expenses:view', 'expenses:manage', 'overheads:view', 'overheads:manage', 'claims:view', 'payroll:view'] as const) expect(hasPermission([role], p)).toBe(false);
    }
    expect(permissionsForRoles(['AUDITOR', 'PAYROLL_VIEWER']).has('payroll:view')).toBe(true); // add-on combines
  });

  it('can read the books through the API', async () => {
    const { call, deps } = world();
    await customer(deps, 'c1');
    for (const path of ['/admin/dashboard', '/admin/expenses', '/admin/overheads', '/admin/claims', '/admin/costing', '/admin/customers/c1/costing', '/admin/reports/profit-loss', '/admin/payments', '/admin/invoices', '/admin/audit', '/admin/config']) {
      expect([path, (await call(['AUDITOR'], 'GET', path)).status]).toEqual([path, 200]);
    }
  });

  it('cannot read customers, staff, operations or payroll', async () => {
    const { call, deps } = world();
    await customer(deps, 'c1');
    for (const path of ['/admin/customers', '/admin/customers/c1', '/admin/staff', '/admin/lockers', '/admin/shipments', '/admin/shopping-requests', '/admin/payroll', '/admin/payroll/staff', '/admin/support/tickets']) {
      expect([path, (await call(['AUDITOR'], 'GET', path)).status]).toEqual([path, 403]);
    }
  });

  it('cannot change anything', async () => {
    const { call } = world();
    const attempts: [string, string, unknown?][] = [
      ['POST', '/admin/expenses', { category: 'OTHER', amountInr: 100, spentOn: '2026-11-01', description: 'x' }],
      ['DELETE', '/admin/expenses/x'],
      ['POST', '/admin/overheads', { category: 'RENT', amountInr: 100, spentOn: '2026-11-01', description: 'x', vendor: 'v', paymentMode: 'UPI' }],
      ['POST', '/admin/overheads/x/void', { reason: 'x' }],
      ['POST', '/admin/overheads/x/receipts/presign', { contentType: 'application/pdf', contentLength: 10 }],
      ['POST', '/admin/claims', { category: 'FUEL', amountInr: 100, spentOn: '2026-11-01', description: 'x' }],
      ['POST', '/admin/claims/x/approve', {}], ['POST', '/admin/claims/x/reject', { note: 'x' }], ['POST', '/admin/claims/x/pay', { paymentMode: 'CASH' }], ['POST', '/admin/claims/x/cancel', {}],
      ['POST', '/admin/payroll', { staffId: 'x' }], ['POST', '/admin/payroll/x/void', { reason: 'x' }],
      ['PUT', '/admin/config', {}], ['POST', '/admin/refunds', {}], ['POST', '/admin/payments/x/record', {}], ['PATCH', '/admin/shipments/x', {}], ['POST', '/admin/staff', {}],
    ];
    for (const [method, path, body] of attempts) expect([method, path, (await call(['AUDITOR', 'PAYROLL_VIEWER'], method, path, body)).status]).toEqual([method, path, 403]);
  });

  it('sees everyone\'s entries and the profit and loss, with payroll left out unless the add-on is given', async () => {
    const { call, deps } = world();
    await call(['OPERATIONS'], 'POST', '/admin/overheads', { category: 'SUPPLIES', amountInr: 118000, gstAmountInr: 18000, spentOn: '2026-11-02', description: 'Tape', vendor: 'KP', paymentMode: 'UPI' }, 'ops-1');
    await call(['SHOPPING_AGENT'], 'POST', '/admin/expenses', { category: 'OTHER', amountInr: 5000, spentOn: '2026-11-03', description: 'Stamps' }, 'agent-1');
    await call(['SHOPPING_AGENT'], 'POST', '/admin/claims', { category: 'FUEL', amountInr: 9000, spentOn: '2026-11-04', description: 'Pickup' }, 'agent-1');
    const now = deps.clock.now().toISOString();
    await deps.repos.payroll.create({ id: 'p1', status: 'ACTIVE', kind: 'SALARY', staffId: 's', staffName: 'S', staffEmail: 's@x', period: '2026-11', basicInr: 2000000, allowances: [], deductionsInr: 0, employerContributionsInr: 0, grossInr: 2000000, netPayInr: 2000000, costInr: 2000000, paidOn: '2026-11-30', paymentMode: 'UPI', recordedBy: 'f', createdAt: now, updatedAt: now, version: 1 } as never);

    expect((await call(['AUDITOR'], 'GET', '/admin/overheads')).json).toMatchObject({ totalInr: 118000, gstInr: 18000, items: [expect.objectContaining({ vendor: 'KP' })] });
    expect((await call(['AUDITOR'], 'GET', '/admin/expenses')).json.items).toHaveLength(1);
    expect((await call(['AUDITOR'], 'GET', '/admin/claims')).json.items).toHaveLength(1);

    const q = '/admin/reports/profit-loss?from=2026-11-01&to=2026-11-30&byMonth=1';
    const plain = (await call(['AUDITOR'], 'GET', q)).json;
    expect(plain.total).toMatchObject({ overheadsInr: 118000, payrollInr: null, totalCostsInr: null, netResultInr: null });
    expect(plain.months[0]).toMatchObject({ payrollInr: null, netResultInr: null });
    expect(JSON.stringify(plain)).not.toContain('2000000');

    const withPayroll = (await call(['AUDITOR', 'PAYROLL_VIEWER'], 'GET', q)).json;
    expect(withPayroll.total).toMatchObject({ payrollInr: 2000000, totalCostsInr: 118000 + 5000 + 2000000, netResultInr: -(118000 + 5000 + 2000000) });
    expect((await call(['AUDITOR', 'PAYROLL_VIEWER'], 'GET', '/admin/payroll')).json).toMatchObject({ costInr: 2000000 });
  });

  it('the payroll add-on alone opens only the payroll register, read-only', async () => {
    const { call } = world();
    expect((await call(['PAYROLL_VIEWER'], 'GET', '/admin/payroll')).status).toBe(200);
    for (const path of ['/admin/expenses', '/admin/overheads', '/admin/claims', '/admin/payments', '/admin/reports/profit-loss', '/admin/dashboard']) expect((await call(['PAYROLL_VIEWER'], 'GET', path)).status).toBe(403);
    expect((await call(['PAYROLL_VIEWER'], 'POST', '/admin/payroll', { staffId: 'x' })).status).toBe(403);
  });

  it('only a manager can remove or void someone else\'s entries; the author can remove their own', async () => {
    const { call } = world();
    const made = (await call(['OPERATIONS'], 'POST', '/admin/expenses', { category: 'OTHER', amountInr: 100, spentOn: '2026-11-01', description: 'x' }, 'ops-1')).json;
    expect((await call(['SUPPORT'], 'DELETE', `/admin/expenses/${made.id}`, undefined, 'sup-1')).status).toBe(403);
    expect((await call(['OPERATIONS'], 'DELETE', `/admin/expenses/${made.id}`, undefined, 'ops-1')).status).toBe(204);
    const again = (await call(['OPERATIONS'], 'POST', '/admin/expenses', { category: 'OTHER', amountInr: 100, spentOn: '2026-11-01', description: 'y' }, 'ops-1')).json;
    expect((await call(['FINANCE'], 'DELETE', `/admin/expenses/${again.id}`, undefined, 'fin-1')).status).toBe(204);
    const o = (await call(['OPERATIONS'], 'POST', '/admin/overheads', { category: 'SUPPLIES', amountInr: 100, spentOn: '2026-11-01', description: 'x', vendor: 'v', paymentMode: 'UPI' }, 'ops-1')).json;
    expect((await call(['SUPPORT'], 'POST', `/admin/overheads/${o.id}/void`, { reason: 'x' }, 'sup-1')).status).toBe(403);
    expect((await call(['FINANCE'], 'POST', `/admin/overheads/${o.id}/void`, { reason: 'dup' }, 'fin-1')).status).toBe(200);
  });
});
