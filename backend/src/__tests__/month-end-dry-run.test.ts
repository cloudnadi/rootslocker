import { describe, expect, it } from 'vitest';
import { adminRouter } from '../api/admin-routes';
import { resolveAdminAuth } from '../auth/context';
import { MemoryStaffDirectory } from '../integrations/staff-directory';
import { createHttpHandler } from '../lib/http';
import { customer, event, testDeps } from './helpers';

/**
 * A dry run of a whole month (November 2026) for a small team, through the real admin API with each person's role.
 * Every expected figure below is worked out by hand in the comments, in rupees; the API speaks paise.
 */
const rs = (rupees: number) => Math.round(rupees * 100);

const PEOPLE = {
  meera: { sub: 'ops-meera', groups: ['OPERATIONS'], name: 'Meera' },
  arun: { sub: 'agent-arun', groups: ['SHOPPING_AGENT'], name: 'Arun' },
  sana: { sub: 'support-sana', groups: ['SUPPORT'], name: 'Sana' },
  divya: { sub: 'fin-divya', groups: ['FINANCE'], name: 'Divya' },
  rahul: { sub: 'super-rahul', groups: ['SUPER_ADMIN'], name: 'Rahul' },
} as const;
type Who = keyof typeof PEOPLE;

async function world() {
  const staff = new MemoryStaffDirectory(Object.values(PEOPLE).map((p) => ({ id: p.sub, email: `${p.sub}@example.com`, name: p.name, roles: [...p.groups] as never })));
  const t = testDeps('2026-11-30T12:00:00.000Z', { staff });
  const api = createHttpHandler({ name: 'a', router: adminRouter(() => t.deps), resolveAuth: resolveAdminAuth });
  const call = async (who: Who, method: string, rawPath: string, body?: unknown, extraQuery?: Record<string, string>) => {
    const p = PEOPLE[who];
    const [path, qs = ''] = rawPath.split('?');
    const query = { ...Object.fromEntries(new URLSearchParams(qs)), ...extraQuery };
    const res = await api(event(method, path!, { claims: { sub: p.sub, email: `${p.sub}@example.com`, 'cognito:groups': [...p.groups] }, body, query }));
    return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : undefined };
  };
  const ok = async (who: Who, method: string, path: string, body?: unknown) => {
    const r = await call(who, method, path, body);
    if (r.status >= 300) throw new Error(`${who} ${method} ${path} → ${r.status} ${JSON.stringify(r.json)}`);
    return r.json;
  };

  // --- Customers and their work this month -------------------------------------------------------------------------
  await customer(t.deps, 'cust-aiko', 'JP', 'JPY');
  await customer(t.deps, 'cust-ben', 'US', 'USD');
  const day = (d: number) => `2026-11-${String(d).padStart(2, '0')}T09:00:00.000Z`;
  const stamp = (d: number) => ({ createdAt: day(d), updatedAt: day(d), version: 1 });
  const { repos } = t.deps;
  await repos.shoppingRequests.create({ id: 'sr-aiko', requestNumber: 'SR-AIKO01', userId: 'cust-aiko', status: 'PURCHASED', items: [], ...stamp(3) } as never);
  await repos.shipments.create({ id: 'sh-aiko', shipmentNumber: 'SH-AIKO01', userId: 'cust-aiko', ...stamp(12) } as never);
  await repos.shipments.create({ id: 'sh-ben', shipmentNumber: 'SH-BEN001', userId: 'cust-ben', ...stamp(15) } as never);
  await repos.shipments.create({ id: 'sh-ben2', shipmentNumber: 'SH-BEN002', userId: 'cust-ben', ...stamp(22) } as never);
  let n = 0;
  const order = (userId: string, subjectType: string, subjectId: string, status: string, rupees: number, d: number) =>
    repos.orders.create({ id: `o${++n}`, orderNumber: `ORD-${n}`, userId, subjectType, subjectId, status, transactionType: 'INTERNATIONAL_SHIPPING', baseAmountInr: rs(rupees), ...stamp(d) } as never);
  await order('cust-aiko', 'SHOPPING_REQUEST', 'sr-aiko', 'PAID', 14500, 5);
  await order('cust-aiko', 'SHIPMENT', 'sh-aiko', 'COMPLETED', 9800, 13);
  await order('cust-ben', 'SHIPMENT', 'sh-ben', 'PAID', 5200, 16);
  await order('cust-ben', 'SHIPMENT', 'sh-ben', 'PENDING_PAYMENT', 3000, 17); // not paid: not income
  await order('cust-ben', 'SHIPMENT', 'sh-ben', 'REFUNDED', 2000, 18); // refunded: not income
  await order('cust-ben', 'SHIPMENT', 'sh-ben2', 'PAID', 7000, 23); // paid, but nobody has entered its costs yet
  return { ...t, call, ok };
}

describe('month-end dry run: November 2026', () => {
  it('runs the whole month and matches the hand-worked figures', async () => {
    const { call, ok, deps } = await world();
    const job = (jobType: string, jobNumber: string) => ({ jobType, jobNumber });

    // ===== Order costs, recorded by the people who incur them ====================================================
    const cost = (who: Who, category: string, rupees: number, spentOn: string, description: string, extra: object = {}) => ok(who, 'POST', '/admin/expenses', { category, amountInr: rs(rupees), spentOn, description, ...extra });
    // Aiko's shopping request SR-AIKO01: goods ₹11,200 + gateway ₹290 = ₹11,490
    await cost('arun', 'PERSONAL_SHOPPING', 11200, '2026-11-04', 'Kimono set and tea', job('SHOPPING_REQUEST', 'SR-AIKO01'));
    await cost('divya', 'PAYMENT_GATEWAY_FEE', 290, '2026-11-05', 'Razorpay fee', job('SHOPPING_REQUEST', 'sr-aiko01'));
    // Aiko's shipment SH-AIKO01: courier ₹6,100 + packing ₹450 + gateway ₹196 = ₹6,746
    await cost('meera', 'COURIER_FEE', 6100, '2026-11-13', 'DHL to Tokyo', job('SHIPMENT', 'SH-AIKO01'));
    await cost('meera', 'COURIER_PACKING_FEE', 450, '2026-11-13', 'Courier box', job('SHIPMENT', 'SH-AIKO01'));
    await cost('divya', 'PAYMENT_GATEWAY_FEE', 196, '2026-11-13', 'Razorpay fee', job('SHIPMENT', 'SH-AIKO01'));
    // Ben's shipment SH-BEN001: courier ₹5,900 + packing ₹300 = ₹6,200 (more than the ₹5,200 he paid: a loss)
    await cost('meera', 'COURIER_FEE', 5900, '2026-11-16', 'FedEx to Chicago', job('SHIPMENT', 'SH-BEN001'));
    await cost('meera', 'COURIER_PACKING_FEE', 300, '2026-11-16', 'Courier box', job('SHIPMENT', 'SH-BEN001'));
    // A cost with no order (₹150)
    await cost('meera', 'OTHER', 150, '2026-11-20', 'Stamp paper');

    // Bad input is refused, and the right people only
    expect((await call('meera', 'POST', '/admin/expenses', { category: 'COURIER_FEE', amountInr: rs(10), spentOn: '2026-11-10', description: 'x', ...job('SHIPMENT', 'SH-NOPE') })).status).toBe(400);
    expect((await call('meera', 'POST', '/admin/expenses', { category: 'COURIER_FEE', amountInr: rs(10), spentOn: '2026-12-25', description: 'future' })).status).toBe(400);
    expect((await call('sana', 'POST', '/admin/expenses', { category: 'OTHER', amountInr: rs(10), spentOn: '2026-11-10', description: 'x' })).status).toBe(201); // Support records costs
    await ok('divya', 'DELETE', `/admin/expenses/${(await call('divya', 'GET', '/admin/expenses', undefined, { category: 'OTHER' })).json.items.find((e: { description: string }) => e.description === 'x').id}`);

    // ===== Overheads (Operations and Finance record them; supplies are overhead, never an order cost) ============
    const overhead = (who: Who, category: string, rupees: number, gst: number, spentOn: string, vendor: string, description: string) =>
      ok(who, 'POST', '/admin/overheads', { category, amountInr: rs(rupees), gstAmountInr: rs(gst), spentOn, description, vendor, paymentMode: 'UPI' });
    await overhead('meera', 'SUPPLIES', 1180, 180, '2026-11-02', 'Kochi Packaging', 'Tape x 20'); //            ₹1,180 (GST 180)
    const dup = await overhead('meera', 'SUPPLIES', 1180, 180, '2026-11-02', 'Kochi Packaging', 'Tape x 20 (entered twice)');
    await ok('meera', 'POST', `/admin/overheads/${dup.id}/void`, { reason: 'Duplicate entry' }); //             voided: not counted
    await overhead('meera', 'SUPPLIES', 5900, 900, '2026-11-09', 'Kochi Packaging', 'Boxes'); //                ₹5,900 (GST 900)
    await overhead('divya', 'RENT', 25000, 0, '2026-11-01', 'Landlord', 'November rent'); //                   ₹25,000
    await overhead('divya', 'UTILITIES', 1180, 180, '2026-11-07', 'Broadband Co', 'Internet'); //               ₹1,180 (GST 180)
    expect((await call('arun', 'POST', '/admin/overheads', { category: 'SUPPLIES', amountInr: 100, spentOn: '2026-11-02', description: 'x', vendor: 'v', paymentMode: 'UPI' })).status).toBe(403); // a shopping agent does not record overheads

    // ===== Staff claims ===========================================================================================
    const claim = (who: Who, category: string, rupees: number, description: string, extra: object = {}) => ok(who, 'POST', '/admin/claims', { category, amountInr: rs(rupees), spentOn: '2026-11-18', description, ...extra });
    const meeraTrip = await claim('meera', 'TRAVEL', 640, 'Bus to Kochi for supplies'); //                       ₹640, general
    const arunFuel = await claim('arun', 'FUEL', 380, 'Pickup run for Aiko', { distanceKm: 38, ...job('SHIPMENT', 'SH-AIKO01') }); // ₹380 for SH-AIKO01
    const arunBad = await claim('arun', 'FOOD', 900, 'Team lunch');  //                                            rejected
    await claim('sana', 'PHONE', 250, 'Data pack'); //                                                          left awaiting approval
    const divyaOwn = await claim('divya', 'TRAVEL', 500, 'Bank visit'); //                                      ₹500, general
    await ok('divya', 'POST', `/admin/claims/${meeraTrip.id}/approve`, {});
    await ok('divya', 'POST', `/admin/claims/${meeraTrip.id}/pay`, { paymentMode: 'CASH' });
    await ok('divya', 'POST', `/admin/claims/${arunFuel.id}/approve`, {}); //                                     approved, not yet paid
    await ok('divya', 'POST', `/admin/claims/${arunBad.id}/reject`, { note: 'Not a business expense' });
    expect((await call('divya', 'POST', `/admin/claims/${divyaOwn.id}/approve`, {})).status).toBe(403); //        nobody approves their own claim
    await ok('rahul', 'POST', `/admin/claims/${divyaOwn.id}/approve`, {});
    await ok('rahul', 'POST', `/admin/claims/${divyaOwn.id}/pay`, { paymentMode: 'UPI' });
    expect((await call('arun', 'POST', `/admin/claims/${meeraTrip.id}/approve`, {})).status).toBe(403); //        only reviewers review

    // ===== Payroll (Divya records everyone's; Rahul records Divya's: nobody records their own) ====================
    const pay = (who: Who, staff: Who, basic: number, allowances: { label: string; amountInr: number }[], deductions: number, employer: number) =>
      call(who, 'POST', '/admin/payroll', { staffId: PEOPLE[staff].sub, period: '2026-11', basicInr: rs(basic), allowances, deductionsInr: rs(deductions), employerContributionsInr: rs(employer), paidOn: '2026-11-30', paymentMode: 'BANK_TRANSFER' });
    expect((await pay('divya', 'meera', 25000, [{ label: 'Travel', amountInr: rs(2000) }], 1800, 3000)).status).toBe(201); // gross 27,000 · net 25,200 · cost 30,000
    const arunWrong = await pay('divya', 'arun', 21000, [], 1500, 2640); //                                       entered wrongly…
    expect((await call('divya', 'POST', '/admin/payroll', { staffId: PEOPLE.arun.sub, period: '2026-11', basicInr: rs(22000), paidOn: '2026-11-30', paymentMode: 'UPI' })).status).toBe(409); // second salary refused
    await ok('divya', 'POST', `/admin/payroll/${arunWrong.json.id}/void`, { reason: 'Wrong basic' }); //          …voided…
    expect((await pay('divya', 'arun', 22000, [], 1500, 2640)).status).toBe(201); //                              …re-recorded: gross 22,000 · net 20,500 · cost 24,640
    expect((await pay('divya', 'sana', 20000, [], 0, 0)).status).toBe(201); //                                    gross 20,000 · net 20,000 · cost 20,000
    expect((await pay('divya', 'divya', 30000, [], 2000, 3600)).status).toBe(403); //                             not your own
    expect((await pay('rahul', 'divya', 30000, [], 2000, 3600)).status).toBe(201); //                             gross 30,000 · net 28,000 · cost 33,600

    // ===== Who can see what =======================================================================================
    for (const who of ['meera', 'arun', 'sana'] as const) {
      expect((await call(who, 'GET', '/admin/payroll')).status).toBe(403);
      expect((await call(who, 'GET', '/admin/reports/profit-loss')).status).toBe(403);
      expect((await call(who, 'GET', '/admin/costing')).status).toBe(403);
    }
    expect((await call('divya', 'GET', '/admin/payroll')).status).toBe(200);
    // Staff see only their own claims and costs
    expect((await call('arun', 'GET', '/admin/claims')).json.items.map((c: { claimantId: string }) => c.claimantId)).toEqual(['agent-arun', 'agent-arun']);
    expect((await call('divya', 'GET', '/admin/claims')).json.items).toHaveLength(5);
    expect((await call('arun', 'GET', '/admin/expenses')).json.items).toHaveLength(1);
    expect((await call('divya', 'GET', '/admin/expenses')).json.items.length).toBeGreaterThanOrEqual(8);

    // ===== The numbers ============================================================================================
    // Income: 14,500 + 9,800 + 5,200 + 7,000 = 36,500 (pending and refunded orders excluded)
    // Order costs: SR-AIKO01 11,490 + SH-AIKO01 6,746 + SH-BEN001 6,200 = 24,436
    // Unlinked costs: 150
    // Overheads: 1,180 + 5,900 + 25,000 + 1,180 = 33,260 (the voided duplicate excluded) · GST 180 + 900 + 0 + 180 = 1,260
    // Staff claims, approved and paid: 640 + 380 + 500 = 1,520 (rejected 900 and waiting 250 excluded)
    // Payroll: 30,000 + 24,640 + 20,000 + 33,600 = 108,240
    const pl = (await ok('divya', 'GET', '/admin/reports/profit-loss?from=2026-11-01&to=2026-11-30&byMonth=1')).total;
    expect(pl).toMatchObject({
      incomeInr: rs(36500), orderCostsInr: rs(24436), grossMarginInr: rs(12064), unlinkedCostsInr: rs(150), overheadsInr: rs(33260),
      staffClaimsInr: rs(1520), payrollInr: rs(108240), overheadGstInr: rs(1260),
    });
    expect(pl.totalCostsInr).toBe(rs(24436 + 150 + 33260 + 1520 + 108240)); // 167,606
    expect(pl.netResultInr).toBe(rs(36500 - 167606)); // −131,106: a small team on a first month's volume
    const report = (await ok('divya', 'GET', '/admin/reports/profit-loss?from=2026-11-01&to=2026-11-30&byMonth=1'));
    expect(report.months).toHaveLength(1);
    expect(report.months[0]).toMatchObject({ month: '2026-11', incomeInr: rs(36500), netResultInr: pl.netResultInr });

    // Income from SH-BEN002 (₹7,000) has no cost entered yet: the report warns, so the margin is not trusted blindly
    expect(report.uncosted).toMatchObject({ orders: 1, incomeInr: rs(7000), items: [expect.objectContaining({ jobId: 'sh-ben2' })] });

    // Margin per order and per customer (income − cost, claims for the order included)
    //   SR-AIKO01: 14,500 − 11,490 = 3,010 (20.8%)   SH-AIKO01: 9,800 − (6,746 + 380 claim) = 2,674 (27.3%)   SH-BEN001: 5,200 − 6,200 = −1,000 (−19.2%)
    const costing = await ok('divya', 'GET', '/admin/costing?from=2026-11-01&to=2026-11-30');
    expect(costing.jobs.map((j: { jobNumber: string; marginInr: number; marginPercent: number }) => [j.jobNumber, j.marginInr, j.marginPercent])).toEqual([
      ['SH-BEN001', rs(-1000), -19.2],
      ['SH-AIKO01', rs(2674), 27.3],
      ['SR-AIKO01', rs(3010), 20.8],
    ]);
    const byName = Object.fromEntries(costing.customers.map((c: { customerId: string }) => [c.customerId, c]));
    expect(byName['cust-aiko']).toMatchObject({ jobs: 2, incomeInr: rs(24300), costInr: rs(18616), marginInr: rs(5684) }); // 11,490 + 6,746 + 380
    expect(byName['cust-ben']).toMatchObject({ jobs: 1, incomeInr: rs(5200), costInr: rs(6200), marginInr: rs(-1000) });
    expect(costing.total).toMatchObject({ incomeInr: rs(29500), costInr: rs(24816), marginInr: rs(4684) });

    // A customer's page: lifetime income from all paid orders, the costs against their orders, and what has no cost yet
    //   Aiko: income 14,500 + 9,800 = 24,300 · cost 11,490 + 6,746 + 380 = 18,616 · margin 5,684 (23.4%) · nothing uncosted
    //   Ben:  income 5,200 + 7,000 = 12,200 (pending and refunded left out) · cost 6,200 · margin 6,000 (49.2%): flattered by the ₹7,000 order with no cost yet
    const aiko = await ok('divya', 'GET', '/admin/customers/cust-aiko/costing');
    expect(aiko).toMatchObject({ incomeInr: rs(24300), costInr: rs(18616), marginInr: rs(5684), marginPercent: 23.4, uncosted: { orders: 0, incomeInr: 0 } });
    expect(aiko.jobs.map((j: { jobNumber: string; marginInr: number }) => [j.jobNumber, j.marginInr])).toEqual([['SH-AIKO01', rs(2674)], ['SR-AIKO01', rs(3010)]]);
    const ben = await ok('divya', 'GET', '/admin/customers/cust-ben/costing');
    expect(ben).toMatchObject({ incomeInr: rs(12200), costInr: rs(6200), marginInr: rs(6000), marginPercent: 49.2, uncosted: { orders: 1, incomeInr: rs(7000) } });
    expect(ben.jobs.map((j: { jobNumber: string; costed: boolean; incomeInr: number }) => [j.jobNumber, j.costed, j.incomeInr])).toEqual([['SH-BEN001', true, rs(5200)], ['SH-BEN002', false, rs(7000)]]);
    for (const who of ['meera', 'arun', 'sana'] as const) expect((await call(who, 'GET', '/admin/customers/cust-aiko/costing')).status).toBe(403);
    expect((await call('divya', 'GET', '/admin/customers/nobody/costing')).status).toBe(404);

    // One order on its own, as seen from the job page
    const aikoShipment = await ok('divya', 'GET', '/admin/costing/SHIPMENT/sh-aiko');
    expect(aikoShipment).toMatchObject({ incomeInr: rs(9800), costInr: rs(7126), marginInr: rs(2674), entries: expect.any(Array), claims: [expect.objectContaining({ amountInr: rs(380) })] });
    expect(aikoShipment.entries).toHaveLength(3);

    // ===== Dashboard for a support agent: totals only, never payroll =============================================
    const dash = await ok('sana', 'GET', '/admin/dashboard?from=2026-11-01&to=2026-11-30T23:59:59Z');
    expect(JSON.stringify(dash)).not.toMatch(/payroll/i);
    expect(dash.overheads).toMatchObject({ totalInr: rs(33260), gstInr: rs(1260), byCategory: { SUPPLIES: rs(7080), RENT: rs(25000), UTILITIES: rs(1180) } });
    expect(dash.claims).toMatchObject({ costInr: rs(1520), awaitingApprovalCount: 1, awaitingApprovalInr: rs(250), toPayInr: rs(380), byCategory: { TRAVEL: rs(1140), FUEL: rs(380) } });
    expect(dash.expenses).toMatchObject({ orderCostsInr: rs(24436), generalInr: rs(150) });

    // ===== The register and the trail ============================================================================
    const register = await ok('divya', 'GET', '/admin/payroll?period=2026-11');
    expect(register).toMatchObject({ grossInr: rs(99000), deductionsInr: rs(5300), netPayInr: rs(93700), employerContributionsInr: rs(9240), costInr: rs(108240) });
    expect(register.items).toHaveLength(4);
    const actions = (await deps.repos.audit.recent({ limit: 200 })).items.map((a) => a.action);
    for (const a of ['expense.recorded', 'expense.deleted', 'overhead.recorded', 'overhead.voided', 'claim.submitted', 'claim.approved', 'claim.rejected', 'claim.paid', 'payroll.recorded', 'payroll.voided']) expect(actions).toContain(a);
  });
});
