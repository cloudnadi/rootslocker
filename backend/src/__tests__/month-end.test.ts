import { describe, expect, it } from 'vitest';
import { adminRouter } from '../api/admin-routes';
import { resolveAdminAuth } from '../auth/context';
import { MemoryStaffDirectory } from '../integrations/staff-directory';
import { createHttpHandler } from '../lib/http';
import { decideClaim, payClaim, submitClaim } from '../services/claims';
import type { AdminActor } from '../services/context';
import { deleteExpense, recordExpense } from '../services/expenses';
import { recordOverhead, voidOverhead } from '../services/overheads';
import { recordPayroll, voidPayroll } from '../services/payroll';
import { customer, event, testDeps } from './helpers';

/** Closing October from a clock on 30 November, with a small, hand-checked set of October books. */
const FIN: AdminActor = { type: 'ADMIN', id: 'fin-1', email: 'fin@test' };
const SUPER: AdminActor = { type: 'ADMIN', id: 'super-1', email: 'super@test' };
const OPS: AdminActor = { type: 'ADMIN', id: 'ops-1', email: 'ops@test' };

async function world(opts: { uncosted?: boolean } = {}) {
  const staff = new MemoryStaffDirectory([
    { id: 'fin-1', email: 'fin@test', name: 'Fin', roles: ['FINANCE'] },
    { id: 'super-1', email: 'super@test', name: 'Super', roles: ['SUPER_ADMIN'] },
    { id: 'ops-1', email: 'ops@test', name: 'Ops', roles: ['OPERATIONS'] },
  ]);
  const t = testDeps('2026-11-30T12:00:00.000Z', { staff });
  const api = createHttpHandler({ name: 'a', router: adminRouter(() => t.deps), resolveAuth: resolveAdminAuth });
  const call = async (groups: string[], method: string, path: string, body?: unknown, sub = 'person') => {
    const res = await api(event(method, path, { claims: { sub, email: `${sub}@example.com`, 'cognito:groups': groups }, body }));
    return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : undefined };
  };
  const { deps } = t;
  await customer(deps, 'c1');
  const oct = (d: number) => `2026-10-${String(d).padStart(2, '0')}T09:00:00.000Z`;
  const stamp = { createdAt: oct(10), updatedAt: oct(10), version: 1 };
  await deps.repos.shipments.create({ id: 'sh1', shipmentNumber: 'SH-OCT001', userId: 'c1', ...stamp } as never);
  await deps.repos.orders.create({ id: 'o1', orderNumber: 'ORD-1', userId: 'c1', subjectType: 'SHIPMENT', subjectId: 'sh1', status: 'PAID', transactionType: 'INTERNATIONAL_SHIPPING', baseAmountInr: 1000000, ...stamp } as never);
  if (opts.uncosted) await deps.repos.orders.create({ id: 'o2', orderNumber: 'ORD-2', userId: 'c1', subjectType: 'SHIPMENT', subjectId: 'sh-nocost', status: 'PAID', transactionType: 'INTERNATIONAL_SHIPPING', baseAmountInr: 300000, ...stamp } as never);

  const cost = await recordExpense(deps, { category: 'COURIER_FEE', amountInr: 600000, spentOn: '2026-10-12', description: 'Courier', jobType: 'SHIPMENT', jobNumber: 'SH-OCT001' }, OPS);
  const overhead = await recordOverhead(deps, { category: 'RENT', amountInr: 200000, gstAmountInr: 0, spentOn: '2026-10-05', description: 'Rent', vendor: 'Landlord', paymentMode: 'BANK_TRANSFER' }, FIN);
  const pay = await recordPayroll(deps, { staffId: 'ops-1', period: '2026-10', basicInr: 500000, paidOn: '2026-10-31', paymentMode: 'BANK_TRANSFER' }, FIN);
  const claim = await submitClaim(deps, { category: 'FUEL', amountInr: 50000, spentOn: '2026-10-20', description: 'Pickup' }, OPS);
  return { ...t, call, cost, overhead, pay, claim };
}
// October: income 10,000 · order costs 6,000 · overheads 2,000 · claims 500 · payroll 5,000 (rupees)
const OCT = { incomeInr: 1000000, orderCostsInr: 600000, grossMarginInr: 400000, unlinkedCostsInr: 0, overheadsInr: 200000, staffClaimsInr: 50000, payrollInr: 500000, totalCostsInr: 1350000, netResultInr: -350000 };

describe('month-end close', () => {
  it('closes a finished month, keeps a snapshot of its books, and audits it', async () => {
    const { deps, claim } = await world();
    await decideClaim(deps, claim.id, 'APPROVED', {}, FIN);
    const { closeMonth } = await import('../services/month-end');
    const c = await closeMonth(deps, '2026-10', { note: 'Reported to CA' }, FIN);
    expect(c).toMatchObject({ id: '2026-10', status: 'CLOSED', closedBy: 'fin-1', note: 'Reported to CA', closeCount: 1, snapshot: OCT });
    expect((await deps.repos.audit.recent({ limit: 30 })).items.map((a) => a.action)).toContain('books.month_closed');
    await expect(closeMonth(deps, '2026-10', {}, FIN)).rejects.toMatchObject({ statusCode: 409 }); // already closed
  });

  it('will not close a month that has not ended, or a bad month', async () => {
    const { deps } = await world();
    const { closeMonth } = await import('../services/month-end');
    await expect(closeMonth(deps, '2026-11', {}, FIN)).rejects.toMatchObject({ statusCode: 400 });
    await expect(closeMonth(deps, '2027-01', {}, FIN)).rejects.toMatchObject({ statusCode: 400 });
    await expect(closeMonth(deps, '2026-13', {}, FIN)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('refuses while a claim for the month still awaits approval, and says which', async () => {
    const { deps, claim } = await world();
    const { closeMonth, previewClose } = await import('../services/month-end');
    expect((await previewClose(deps, '2026-10')).blockers.pendingClaims).toMatchObject({ count: 1, amountInr: 50000, numbers: [claim.claimNumber] });
    await expect(closeMonth(deps, '2026-10', {}, FIN)).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining(claim.claimNumber) });
    await decideClaim(deps, claim.id, 'REJECTED', { note: 'duplicate' }, FIN); // rejecting also clears it
    expect((await closeMonth(deps, '2026-10', {}, FIN)).status).toBe('CLOSED');
  });

  it('warns about paid orders with no costs and only closes over them knowingly', async () => {
    const { deps, claim } = await world({ uncosted: true });
    await decideClaim(deps, claim.id, 'APPROVED', {}, FIN);
    const { closeMonth, previewClose } = await import('../services/month-end');
    expect((await previewClose(deps, '2026-10')).warnings.uncostedOrders).toEqual({ count: 1, incomeInr: 300000 });
    await expect(closeMonth(deps, '2026-10', {}, FIN)).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining('no costs recorded') });
    expect(await closeMonth(deps, '2026-10', { acknowledgeUncosted: true }, FIN)).toMatchObject({ status: 'CLOSED', acknowledgedUncostedOrders: 1 });
  });

  it('locks every ledger for the closed month, but not other months', async () => {
    const { deps, claim, cost, overhead, pay } = await world();
    await decideClaim(deps, claim.id, 'APPROVED', {}, FIN);
    const { closeMonth } = await import('../services/month-end');
    await closeMonth(deps, '2026-10', {}, FIN);
    const closed = { statusCode: 409, message: expect.stringContaining('October 2026 is closed') };

    await expect(recordExpense(deps, { category: 'OTHER', amountInr: 100, spentOn: '2026-10-25', description: 'late' }, OPS)).rejects.toMatchObject(closed);
    await expect(deleteExpense(deps, cost.id, OPS, false)).rejects.toMatchObject(closed);
    await expect(recordOverhead(deps, { category: 'RENT', amountInr: 100, gstAmountInr: 0, spentOn: '2026-10-25', description: 'x', vendor: 'v', paymentMode: 'UPI' }, FIN)).rejects.toMatchObject(closed);
    await expect(voidOverhead(deps, overhead.id, { reason: 'x' }, FIN, true)).rejects.toMatchObject(closed);
    await expect(submitClaim(deps, { category: 'FUEL', amountInr: 100, spentOn: '2026-10-25', description: 'x' }, OPS)).rejects.toMatchObject(closed);
    await expect(recordPayroll(deps, { staffId: 'super-1', period: '2026-10', basicInr: 100000, paidOn: '2026-10-31', paymentMode: 'UPI' }, FIN)).rejects.toMatchObject(closed);
    await expect(voidPayroll(deps, pay.id, { reason: 'x' }, SUPER)).rejects.toMatchObject(closed);

    // Other months are untouched, and so is anything that does not change a closed month's figures
    await recordExpense(deps, { category: 'OTHER', amountInr: 100, spentOn: '2026-11-02', description: 'November' }, OPS);
    await recordOverhead(deps, { category: 'RENT', amountInr: 100, gstAmountInr: 0, spentOn: '2026-11-02', description: 'x', vendor: 'v', paymentMode: 'UPI' }, FIN);
    expect((await payClaim(deps, claim.id, { paymentMode: 'CASH' }, SUPER)).status).toBe('PAID'); // settling an approved claim changes no figures
  });

  it('refuses to approve a claim into a closed month, but still lets it be rejected', async () => {
    const { deps, claim } = await world();
    await decideClaim(deps, claim.id, 'REJECTED', { note: 'x' }, FIN);
    const { closeMonth } = await import('../services/month-end');
    await closeMonth(deps, '2026-10', {}, FIN);
    // A claim that was already waiting when the lock came in (e.g. entered before this feature existed)
    const now = deps.clock.now().toISOString();
    await deps.repos.claims.create({ ...claim, id: 'old', claimNumber: 'CLM-OLD001', status: 'SUBMITTED', receipts: [], createdAt: now, updatedAt: now, version: 1 } as never);
    await expect(decideClaim(deps, 'old', 'APPROVED', {}, FIN)).rejects.toMatchObject({ statusCode: 409 });
    expect((await decideClaim(deps, 'old', 'REJECTED', { note: 'too late' }, FIN)).status).toBe('REJECTED');
  });

  it('can be reopened by a Super Admin with a reason, corrected, and closed again', async () => {
    const { deps, claim, cost } = await world();
    await decideClaim(deps, claim.id, 'APPROVED', {}, FIN);
    const { closeMonth, reopenMonth, checkMonth } = await import('../services/month-end');
    await closeMonth(deps, '2026-10', {}, FIN);
    await expect(reopenMonth(deps, '2026-10', {}, SUPER)).rejects.toMatchObject({ statusCode: 400 }); // reason required
    await expect(reopenMonth(deps, '2026-09', { reason: 'x' }, SUPER)).rejects.toMatchObject({ statusCode: 400 }); // not closed
    expect(await reopenMonth(deps, '2026-10', { reason: 'Courier invoice was wrong' }, SUPER)).toMatchObject({ status: 'REOPENED', reopenedBy: 'super-1', reopenReason: 'Courier invoice was wrong' });

    await deleteExpense(deps, cost.id, OPS, false); // unlocked again
    await recordExpense(deps, { category: 'COURIER_FEE', amountInr: 550000, spentOn: '2026-10-12', description: 'Courier (corrected)', jobType: 'SHIPMENT', jobNumber: 'SH-OCT001' }, OPS);
    const again = await closeMonth(deps, '2026-10', {}, FIN);
    expect(again).toMatchObject({ status: 'CLOSED', closeCount: 2, snapshot: { orderCostsInr: 550000, netResultInr: -300000 } });
    expect((await checkMonth(deps, '2026-10', true)).matches).toBe(true);
    const actions = (await deps.repos.audit.recent({ limit: 50 })).items.map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['books.month_closed', 'books.month_reopened']));
  });

  it('shows when income changed after the close, since payments cannot be locked', async () => {
    const { deps, claim } = await world();
    await decideClaim(deps, claim.id, 'APPROVED', {}, FIN);
    const { closeMonth, checkMonth } = await import('../services/month-end');
    await closeMonth(deps, '2026-10', {}, FIN);
    expect((await checkMonth(deps, '2026-10', true)).matches).toBe(true);
    const oct = '2026-10-28T09:00:00.000Z';
    await deps.repos.orders.create({ id: 'late', orderNumber: 'ORD-LATE', userId: 'c1', subjectType: 'SHIPMENT', subjectId: 'sh1', status: 'PAID', transactionType: 'INTERNATIONAL_SHIPPING', baseAmountInr: 200000, createdAt: oct, updatedAt: oct, version: 1 } as never);
    const check = await checkMonth(deps, '2026-10', true);
    expect(check.matches).toBe(false);
    expect(check.differences).toEqual([{ line: 'incomeInr', closedInr: 1000000, nowInr: 1200000 }]);
    await expect(checkMonth(deps, '2026-09', true)).rejects.toMatchObject({ statusCode: 400 }); // never closed
    // Without payroll access the payroll line and the totals that include it are withheld
    const masked = await checkMonth(deps, '2026-10', false);
    expect(masked.snapshot).toMatchObject({ payrollInr: null, totalCostsInr: null, netResultInr: null, incomeInr: 1000000 });
    expect(JSON.stringify(masked)).not.toContain('500000');
  });
});

describe('month-end close through the API', () => {
  it('lets Finance close, only a Super Admin reopen, and everyone else read or nothing', async () => {
    const { call, deps, claim } = await world();
    await decideClaim(deps, claim.id, 'APPROVED', {}, FIN);

    expect((await call(['AUDITOR'], 'POST', '/admin/books/months/2026-10/close', {})).status).toBe(403);
    expect((await call(['OPERATIONS'], 'POST', '/admin/books/months/2026-10/close', {})).status).toBe(403);
    expect((await call(['AUDITOR'], 'GET', '/admin/books/months/2026-10/preview')).status).toBe(403);
    expect((await call(['OPERATIONS'], 'GET', '/admin/books/months')).status).toBe(403);

    const closed = await call(['FINANCE'], 'POST', '/admin/books/months/2026-10/close', {}, 'fin-1');
    expect(closed).toMatchObject({ status: 200, json: { status: 'CLOSED', snapshot: OCT } });
    expect((await call(['FINANCE'], 'POST', '/admin/books/months/2026-10/reopen', { reason: 'x' }, 'fin-1')).status).toBe(403);
    expect((await call(['AUDITOR'], 'POST', '/admin/books/months/2026-10/reopen', { reason: 'x' })).status).toBe(403);

    const list = (await call(['AUDITOR'], 'GET', '/admin/books/months')).json;
    expect(list.currentMonth).toBe('2026-11');
    expect(list.items).toHaveLength(12);
    expect(list.items[0]).toMatchObject({ month: '2026-11', status: 'OPEN', ended: false });
    const oct = list.items.find((m: { month: string }) => m.month === '2026-10');
    expect(oct).toMatchObject({ status: 'CLOSED', name: 'October 2026', ended: true });
    expect(oct.close.snapshot).toMatchObject({ incomeInr: 1000000, payrollInr: null, totalCostsInr: null, netResultInr: null }); // an auditor sees no payroll
    expect((await call(['AUDITOR', 'PAYROLL_VIEWER'], 'GET', '/admin/books/months')).json.items.find((m: { month: string }) => m.month === '2026-10').close.snapshot).toMatchObject(OCT);
    expect((await call(['AUDITOR'], 'GET', '/admin/books/months/2026-10/check')).json).toMatchObject({ matches: true });

    // Anyone who works a ledger can see which months are closed (no figures), so their pages can mark locked entries
    expect((await call(['OPERATIONS'], 'GET', '/admin/books/closed-months')).json).toEqual({ months: ['2026-10'] });
    expect((await call(['AUDITOR'], 'GET', '/admin/books/closed-months')).status).toBe(200);
    expect((await call([], 'GET', '/admin/books/closed-months')).status).toBe(403);

    // The lock applies through the API too
    const blocked = await call(['OPERATIONS'], 'POST', '/admin/expenses', { category: 'OTHER', amountInr: 100, spentOn: '2026-10-25', description: 'late' }, 'ops-1');
    expect(blocked.status).toBe(409);
    expect(blocked.json.error.message).toContain('October 2026 is closed');
    expect((await call(['SUPER_ADMIN'], 'POST', '/admin/books/months/2026-10/reopen', { reason: 'Correction' }, 'super-1')).json).toMatchObject({ status: 'REOPENED' });
    expect((await call(['OPERATIONS'], 'POST', '/admin/expenses', { category: 'OTHER', amountInr: 100, spentOn: '2026-10-25', description: 'late' }, 'ops-1')).status).toBe(201);
  });
});
