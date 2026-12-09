import { describe, expect, it } from 'vitest';
import { hasPermission } from '@rootslocker/shared';
import { adminDashboard } from '../services/dashboard';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { costingOverview, jobCosting } from '../services/costing';
import { deleteExpense, listExpenses, recordExpense } from '../services/expenses';
import type { AdminActor } from '../services/context';
import { customer, testDeps } from './helpers';

const STAFF: AdminActor = { type: 'ADMIN', id: 'staff-1', email: 'staff@test' };
const OTHER: AdminActor = { type: 'ADMIN', id: 'staff-2', email: 'other@test' };
const base = { category: 'COURIER_FEE', amountInr: 25000, spentOn: '2026-08-30', description: 'Pickup from Kochi' };

describe('staff expenses', () => {
  it('records an expense, audits it, and rejects bad input', async () => {
    const { deps } = testDeps();
    const e = await recordExpense(deps, { ...base, reference: 'AWB123' }, STAFF);
    expect(e).toMatchObject({ category: 'COURIER_FEE', amountInr: 25000, recordedBy: 'staff-1', reference: 'AWB123' });
    expect((await deps.repos.audit.recent({ limit: 5 })).items.map((a) => a.action)).toContain('expense.recorded');
    await expect(recordExpense(deps, { ...base, category: 'LUNCH' }, STAFF)).rejects.toMatchObject({ statusCode: 400 });
    await expect(recordExpense(deps, { ...base, amountInr: 0 }, STAFF)).rejects.toMatchObject({ statusCode: 400 });
    await expect(recordExpense(deps, { ...base, spentOn: '2026-12-01' }, STAFF)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('shows staff only their own entries, and readers everyone\'s, with totals per category', async () => {
    const { deps } = testDeps();
    await recordExpense(deps, base, STAFF);
    await recordExpense(deps, { ...base, category: 'OTHER', amountInr: 10000, description: 'Tape' }, OTHER);
    const own = await listExpenses(deps, STAFF, false, {});
    expect(own.items).toHaveLength(1);
    const all = await listExpenses(deps, STAFF, true, {});
    expect(all).toMatchObject({ totalInr: 35000, summary: { COURIER_FEE: 25000, OTHER: 10000, PERSONAL_SHOPPING: 0 } });
    expect((await listExpenses(deps, STAFF, true, { category: 'OTHER' })).items).toHaveLength(1);
    expect((await listExpenses(deps, STAFF, true, { from: '2026-09-01' })).items).toHaveLength(0);
  });

  it('lets only the author or a reader remove an entry', async () => {
    const { deps } = testDeps();
    const e = await recordExpense(deps, base, STAFF);
    await expect(deleteExpense(deps, e.id, OTHER, false)).rejects.toMatchObject({ statusCode: 403 });
    await deleteExpense(deps, e.id, OTHER, true);
    expect((await listExpenses(deps, STAFF, true, {})).items).toHaveLength(0);
  });

  it('appears on the dashboard for the period', async () => {
    const { deps } = testDeps();
    await recordExpense(deps, base, STAFF);
    await recordExpense(deps, { ...base, category: 'PERSONAL_SHOPPING', amountInr: 5000, spentOn: '2026-07-01' }, STAFF);
    const d = await adminDashboard(deps, { from: '2026-08-01' });
    expect(d.metrics.expensesInr).toBe(25000);
    expect(d.expenses.byCategory.COURIER_FEE).toBe(25000);
    expect((await adminDashboard(deps, {})).expenses.totalInr).toBe(30000);
  });

  it('links a cost to the job and takes the customer from it', async () => {
    const { deps } = testDeps();
    const c = await customer(deps, 'cust-1');
    const lockerId = (await deps.repos.lockers.listAllByOwner(c.userId))[0]!.lockerId;
    const now = deps.clock.now().toISOString();
    await deps.repos.shipments.create({ id: 'ship-1', shipmentNumber: 'SH-AAA111', userId: 'cust-1', createdAt: now, updatedAt: now, version: 1 } as never);
    await deps.repos.shoppingRequests.create({ id: 'sr-1', requestNumber: 'SR-BBB222', userId: 'cust-1', status: 'PURCHASED', items: [], createdAt: now, updatedAt: now, version: 1 } as never);

    const ship = await recordExpense(deps, { ...base, amountInr: 4000, jobType: 'SHIPMENT', jobNumber: 'sh-aaa111' }, STAFF);
    expect(ship).toMatchObject({ jobType: 'SHIPMENT', jobId: 'ship-1', jobNumber: 'SH-AAA111', customerId: 'cust-1', customerLockerId: lockerId, customerName: 'Customer cust-1' });
    await recordExpense(deps, { ...base, category: 'PERSONAL_SHOPPING', amountInr: 50000, jobType: 'SHOPPING_REQUEST', jobNumber: 'SR-BBB222' }, STAFF);
    await recordExpense(deps, { ...base, category: 'OTHER', amountInr: 10000 }, STAFF);

    await expect(recordExpense(deps, { ...base, jobType: 'SHIPMENT', jobNumber: 'SH-NOPE' }, STAFF)).rejects.toMatchObject({ statusCode: 400 });
    await expect(recordExpense(deps, { ...base, jobNumber: 'SH-AAA111' }, STAFF)).rejects.toMatchObject({ statusCode: 400 });

    expect(await listExpenses(deps, STAFF, true, {})).toMatchObject({ generalInr: 10000, orderCostsInr: 54000 });
    expect((await listExpenses(deps, STAFF, true, { scope: 'GENERAL' })).items).toHaveLength(1);
    expect((await listExpenses(deps, STAFF, true, { jobType: 'SHIPMENT', jobId: 'ship-1' })).items).toHaveLength(1);
    expect((await listExpenses(deps, STAFF, true, { customerId: 'cust-1' })).items).toHaveLength(2);
    expect((await adminDashboard(deps, {})).expenses).toMatchObject({ generalInr: 10000, orderCostsInr: 54000 });
  });

  it('sets income against cost for each job and customer', async () => {
    const { deps } = testDeps();
    await customer(deps, 'cust-1');
    const now = deps.clock.now().toISOString();
    const stamp = { createdAt: now, updatedAt: now, version: 1 };
    await deps.repos.shipments.create({ id: 'ship-1', shipmentNumber: 'SH-AAA111', userId: 'cust-1', ...stamp } as never);
    await deps.repos.shipments.create({ id: 'ship-2', shipmentNumber: 'SH-CCC333', userId: 'cust-1', ...stamp } as never);
    const order = (id: string, subjectId: string, status: string, baseAmountInr: number) =>
      deps.repos.orders.create({ id, orderNumber: id, userId: 'cust-1', status, subjectType: 'SHIPMENT', subjectId, baseAmountInr, ...stamp } as never);
    await order('o1', 'ship-1', 'PAID', 200000);
    await order('o2', 'ship-1', 'PENDING_PAYMENT', 99999); // unpaid: not income
    await order('o3', 'ship-2', 'COMPLETED', 100000);
    await recordExpense(deps, { ...base, amountInr: 120000, jobType: 'SHIPMENT', jobNumber: 'SH-AAA111' }, STAFF);
    await recordExpense(deps, { ...base, category: 'COURIER_PACKING_FEE', amountInr: 30000, jobType: 'SHIPMENT', jobNumber: 'SH-AAA111' }, STAFF);
    await recordExpense(deps, { ...base, amountInr: 130000, jobType: 'SHIPMENT', jobNumber: 'SH-CCC333' }, STAFF);

    expect(await jobCosting(deps, 'SHIPMENT', 'ship-1')).toMatchObject({ incomeInr: 200000, costInr: 150000, marginInr: 50000, marginPercent: 25 });
    const o = await costingOverview(deps, {});
    expect(o.jobs.map((j) => [j.jobNumber, j.marginInr])).toEqual([['SH-CCC333', -30000], ['SH-AAA111', 50000]]); // worst first
    expect(o.customers).toEqual([expect.objectContaining({ customerId: 'cust-1', jobs: 2, incomeInr: 300000, costInr: 280000, marginInr: 20000 })]);
    expect(o.total).toMatchObject({ incomeInr: 300000, costInr: 280000 });
    expect((await costingOverview(deps, { from: '2026-09-01' })).jobs).toHaveLength(0);
  });

  it('never reads expenses from customer-facing code', () => {
    const root = join(__dirname, '..');
    const forbidden = /repos\.(expenses|overheads|claims|payroll)|services\/(expenses|costing|overheads|claims|payroll|reports|period-lock|month-end)|from '\.\/(expenses|costing|overheads|claims|payroll|reports|period-lock|month-end)'/;
    const allowed = new Set(['expenses.ts', 'costing.ts', 'overheads.ts', 'claims.ts', 'payroll.ts', 'reports.ts', 'period-lock.ts', 'month-end.ts', 'dashboard.ts']);
    const files = [join(root, 'api/customer-routes.ts'), join(root, 'api/public-routes.ts'), ...readdirSync(join(root, 'services')).filter((f) => !allowed.has(f)).map((f) => join(root, 'services', f))];
    expect(files.filter((f) => statSync(f).isFile() && forbidden.test(readFileSync(f, 'utf8')))).toEqual([]);
  });

  it('is available to the staff who handle goods, and readable by Finance', () => {
    for (const role of ['OPERATIONS', 'SHOPPING_AGENT', 'SUPPORT', 'FINANCE']) expect(hasPermission([role], 'expenses:write')).toBe(true);
    expect(hasPermission(['FINANCE'], 'expenses:view')).toBe(true);
    expect(hasPermission(['SHOPPING_AGENT'], 'expenses:view')).toBe(false);
  });
});
