import { describe, expect, it } from 'vitest';
import { hasPermission } from '@rootslocker/shared';
import { MemoryStaffDirectory } from '../integrations/staff-directory';
import { submitClaim, decideClaim } from '../services/claims';
import type { AdminActor } from '../services/context';
import { recordExpense } from '../services/expenses';
import { listPayroll, payrollStaff, recordPayroll, voidPayroll } from '../services/payroll';
import { recordOverhead } from '../services/overheads';
import { profitAndLoss } from '../services/reports';
import { customer, testDeps } from './helpers';

const FIN: AdminActor = { type: 'ADMIN', id: 'fin-1', email: 'fin@test' };
const SUPER: AdminActor = { type: 'ADMIN', id: 'super-1', email: 'super@test' };
const STAFF: AdminActor = { type: 'ADMIN', id: 'ops-1', email: 'ops@test' };

function setup() {
  const staff = new MemoryStaffDirectory([
    { id: 'fin-1', email: 'fin@test', name: 'Fin', roles: ['FINANCE'] },
    { id: 'super-1', email: 'super@test', name: 'Super', roles: ['SUPER_ADMIN'] },
    { id: 'ops-1', email: 'ops@test', name: 'Ops Person', roles: ['OPERATIONS'] },
  ]);
  const t = testDeps(undefined, { staff });
  return t.deps;
}
const pay = { staffId: 'ops-1', period: '2026-08', basicInr: 2000000, allowances: [{ label: 'Travel', amountInr: 300000 }], deductionsInr: 150000, employerContributionsInr: 240000, paidOn: '2026-08-31', paymentMode: 'BANK_TRANSFER', paymentReference: 'UTR1' };

describe('payroll register', () => {
  it('records pay with gross, net and cost worked out', async () => {
    const deps = setup();
    const e = await recordPayroll(deps, pay, FIN);
    expect(e).toMatchObject({ kind: 'SALARY', staffName: 'Ops Person', grossInr: 2300000, netPayInr: 2150000, costInr: 2540000, status: 'ACTIVE' });
    expect((await deps.repos.audit.recent({ limit: 5 })).items.map((a) => a.action)).toContain('payroll.recorded');
    expect((await payrollStaff(deps)).items.map((m) => m.id)).toContain('ops-1');
  });

  it('validates input', async () => {
    const deps = setup();
    for (const bad of [{ staffId: 'nobody' }, { period: '2026-13' }, { basicInr: 0 }, { paidOn: '2026-12-31' }, { deductionsInr: 99999999 }, { paymentMode: 'BARTER' }]) {
      await expect(recordPayroll(deps, { ...pay, ...bad }, FIN)).rejects.toMatchObject({ statusCode: expect.any(Number) });
    }
  });

  it('refuses a second salary for the same month until the first is voided', async () => {
    const deps = setup();
    const first = await recordPayroll(deps, pay, FIN);
    await expect(recordPayroll(deps, pay, FIN)).rejects.toMatchObject({ statusCode: 409 });
    await recordPayroll(deps, { ...pay, kind: 'BONUS', basicInr: 500000, allowances: [], deductionsInr: 0, employerContributionsInr: 0 }, FIN); // a bonus is separate
    await voidPayroll(deps, first.id, { reason: 'Wrong amount' }, SUPER);
    await recordPayroll(deps, { ...pay, basicInr: 2100000 }, FIN);
    expect((await listPayroll(deps, { period: '2026-08' })).items).toHaveLength(2);
    expect((await listPayroll(deps, { includeVoided: true })).items.find((e) => e.id === first.id)).toMatchObject({ status: 'VOIDED', voidReason: 'Wrong amount', voidedBy: 'super-1' });
  });

  it('never lets anyone record or change their own pay', async () => {
    const deps = setup();
    await expect(recordPayroll(deps, { ...pay, staffId: 'fin-1' }, FIN)).rejects.toMatchObject({ statusCode: 403 });
    const own = await recordPayroll(deps, { ...pay, staffId: 'fin-1' }, SUPER);
    await expect(voidPayroll(deps, own.id, { reason: 'x' }, FIN)).rejects.toMatchObject({ statusCode: 403 });
    await expect(voidPayroll(deps, own.id, {}, SUPER)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('is restricted to Finance and Super Admin', () => {
    for (const p of ['payroll:manage', 'reports:finance'] as const) {
      expect(hasPermission(['SUPER_ADMIN'], p)).toBe(true);
      expect(hasPermission(['FINANCE'], p)).toBe(true);
      for (const role of ['OPERATIONS', 'SHOPPING_AGENT', 'SUPPORT', 'CONTENT_MANAGER']) expect(hasPermission([role], p)).toBe(false);
    }
  });
});

describe('profit and loss', () => {
  it('sets income against every kind of cost, in total and by month', async () => {
    const deps = setup();
    await customer(deps, 'cust-1');
    const aug = '2026-08-15T10:00:00.000Z';
    const stamp = { createdAt: aug, updatedAt: aug, version: 1 };
    await deps.repos.shipments.create({ id: 'ship-1', shipmentNumber: 'SH-AAA111', userId: 'cust-1', ...stamp } as never);
    await deps.repos.orders.create({ id: 'o1', orderNumber: 'o1', userId: 'cust-1', status: 'PAID', transactionType: 'INTERNATIONAL_SHIPPING', subjectType: 'SHIPMENT', subjectId: 'ship-1', baseAmountInr: 1000000, ...stamp } as never);
    await recordExpense(deps, { category: 'COURIER_FEE', amountInr: 400000, spentOn: '2026-08-20', description: 'Courier', jobType: 'SHIPMENT', jobNumber: 'SH-AAA111' }, STAFF);
    await recordExpense(deps, { category: 'OTHER', amountInr: 10000, spentOn: '2026-08-21', description: 'Unlinked' }, STAFF);
    await recordOverhead(deps, { category: 'SUPPLIES', amountInr: 118000, gstAmountInr: 18000, spentOn: '2026-08-22', description: 'Tape', vendor: 'KP', paymentMode: 'UPI' }, STAFF);
    const c = await submitClaim(deps, { category: 'FUEL', amountInr: 85000, spentOn: '2026-08-23', description: 'Pickup' }, STAFF);
    await decideClaim(deps, c.id, 'APPROVED', {}, FIN);
    await recordPayroll(deps, pay, FIN);
    await recordOverhead(deps, { category: 'RENT', amountInr: 500000, gstAmountInr: 0, spentOn: '2026-07-05', description: 'July rent', vendor: 'Landlord', paymentMode: 'BANK_TRANSFER' }, STAFF);

    const r = await profitAndLoss(deps, { from: '2026-08-01', to: '2026-08-31' }, true);
    expect(r.total).toMatchObject({ incomeInr: 1000000, orderCostsInr: 400000, grossMarginInr: 600000, unlinkedCostsInr: 10000, overheadsInr: 118000, staffClaimsInr: 85000, payrollInr: 2540000, overheadGstInr: 18000 });
    expect(r.total.totalCostsInr!).toBe(400000 + 10000 + 118000 + 85000 + 2540000);
    expect(r.total.netResultInr).toBe(1000000 - r.total.totalCostsInr!);
    expect(r.months).toHaveLength(1);

    const two = await profitAndLoss(deps, { from: '2026-07-01', to: '2026-08-31' }, true);
    expect(two.months!.map((m) => m.month)).toEqual(['2026-07', '2026-08']);
    expect(two.months![0]).toMatchObject({ incomeInr: 0, overheadsInr: 500000, payrollInr: 0 });
    expect(two.total.overheadsInr).toBe(618000);
    await expect(profitAndLoss(deps, { from: '2026-09-02', to: '2026-09-01' }, false)).rejects.toMatchObject({ statusCode: 400 });
    await expect(profitAndLoss(deps, { from: '2020-01-01', to: '2026-09-01' }, true)).rejects.toMatchObject({ statusCode: 400 });
  });
});
