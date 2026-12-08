import { describe, expect, it } from 'vitest';
import { hasPermission } from '@rootslocker/shared';
import { adminDashboard } from '../services/dashboard';
import { deleteExpense, listExpenses, recordExpense } from '../services/expenses';
import type { AdminActor } from '../services/context';
import { testDeps } from './helpers';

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
    await recordExpense(deps, { ...base, category: 'SUPPLIES', amountInr: 10000, description: 'Tape' }, OTHER);
    const own = await listExpenses(deps, STAFF, false, {});
    expect(own.items).toHaveLength(1);
    const all = await listExpenses(deps, STAFF, true, {});
    expect(all).toMatchObject({ totalInr: 35000, summary: { COURIER_FEE: 25000, SUPPLIES: 10000, PERSONAL_SHOPPING: 0 } });
    expect((await listExpenses(deps, STAFF, true, { category: 'SUPPLIES' })).items).toHaveLength(1);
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

  it('is available to the staff who handle goods, and readable by Finance', () => {
    for (const role of ['OPERATIONS', 'SHOPPING_AGENT', 'SUPPORT', 'FINANCE']) expect(hasPermission([role], 'expenses:write')).toBe(true);
    expect(hasPermission(['FINANCE'], 'expenses:read')).toBe(true);
    expect(hasPermission(['SHOPPING_AGENT'], 'expenses:read')).toBe(false);
  });
});
