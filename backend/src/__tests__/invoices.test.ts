import { describe, expect, it } from 'vitest';
import { DEFAULT_COURIERS } from '@rootslocker/shared';
import { getPublicConfig, updateConfig } from '../services/config';
import { adminInvoiceFile, buildInvoicePdf, customerInvoice, invoiceStates, issueInvoiceForPayment, listInvoices, retryPendingInvoices } from '../services/invoices';
import { registerExpectedPackages } from '../services/locker';
import { addListItem } from '../services/shopping-list';
import { clearTestData } from '../services/test-data';
import { listCustomerPayments, recordPayment } from '../services/payments';
import { approveQuotation, createQuotation, sendQuotation } from '../services/quotations';
import { adminUpdateRequest, createShoppingRequest } from '../services/shopping';
import { ADMIN, customer, testDeps } from './helpers';

const actor = (id: string) => ({ type: 'CUSTOMER' as const, id });
const GST = { gstin: '32AAAAA0000A1ZB', stateCode: '32', invoicePrefix: 'RL', defaultRatePct: 18, rateByCode: {}, sacByCode: { DEFAULT: '998599', INTERNATIONAL_SHIPPING: '996812' }, exportZeroRated: true, lutNumber: 'LUT-2026-1', invoiceNotes: 'Bank: Example Bank, A/c 0000' };
const text = (b: Buffer) => b.toString('latin1');

async function setup(opts: { gst?: typeof GST | null; country?: string; currency?: 'JPY' | 'INR'; taxes?: boolean; region?: string } = {}) {
  const t = testDeps('2026-11-08T09:00:00.000Z');
  const country = opts.country ?? 'JP';
  const currency = opts.currency ?? 'JPY';
  await updateConfig(t.deps, { expectedVersion: 0, exchangeRates: { JPY: 0.5 }, ...(opts.gst === null ? {} : { gst: opts.gst ?? GST }), business: { legalName: 'ROOTSLOCKER GLOBAL PRIVATE LIMITED', registeredAddress: '12 Example Road, Kochi, Kerala 682001', supportEmail: 'support@rootslocker.com', grievanceOfficerName: 'G', grievanceOfficerEmail: 'g@rootslocker.com', jurisdiction: 'Kochi' } }, ADMIN);
  // The invoice follows the billing address, so an Indian customer's state comes from it.
  await customer(t.deps, 'u1', country, currency, opts.region ? { region: opts.region, country: 'IN' } : true);
  const sr = await createShoppingRequest(t.deps, 'u1', { items: [{ productName: 'Saree', quantity: 1 }] }, actor('u1'));
  await adminUpdateRequest(t.deps, sr.id, { expectedVersion: 1, status: 'REVIEWING' }, ADMIN);
  const q = await createQuotation(t.deps, { subjectType: 'SHOPPING_REQUEST', subjectId: sr.id, pricing: { productValueInr: 850_000, applyServiceFee: true, ...(opts.taxes ? { taxes: [{ label: 'GST 18%', ratePct: 18 }] } : {}) }, displayCurrency: currency }, ADMIN);
  await sendQuotation(t.deps, q.id, ADMIN);
  const total = (await t.deps.repos.quotations.getOrThrow(q.id)).totalDisplay;
  const { payment } = await approveQuotation(t.deps, 'u1', q.id, { confirm: true, acceptTerms: true, expectedTotal: total, expectedCurrency: 'INR' }, actor('u1'));
  return { ...t, payment, q };
}

describe('GST invoices', () => {
  it('is issued when a payment is marked paid, with a sequential number and the right export treatment', async () => {
    const { deps, payment } = await setup();
    expect(await deps.repos.invoices.get(payment.id)).toBeUndefined(); // not paid yet
    await recordPayment(deps, payment.id, { status: 'PAID' }, ADMIN);
    const inv = (await deps.repos.invoices.get(payment.id))!;
    expect(inv).toMatchObject({ invoiceNumber: 'RL/26-27/E/00001', series: 'E', financialYear: '2026-27', status: 'ISSUED', supply: 'EXPORT', placeOfSupply: '96-Other Countries (Japan)', taxBasis: 'ZERO_RATED_EXPORT', lutNumber: 'LUT-2026-1', notes: 'Bank: Example Bank, A/c 0000' });
    expect(inv.supplier).toMatchObject({ gstin: '32AAAAA0000A1ZB', stateCode: '32', legalName: 'ROOTSLOCKER GLOBAL PRIVATE LIMITED' });
    expect(inv.customer).toMatchObject({ country: 'JP' });
    expect(inv.totals.igst + inv.totals.cgst + inv.totals.sgst).toBe(0);
    const order = await deps.repos.orders.getOrThrow(payment.orderId);
    expect(inv.totals.total).toBe(order.baseAmountInr); // always adds up to what was paid
    // Personal Shopper: the product cost is a pure agent reimbursement (outside GST), the fee a zero-rated export.
    expect(inv.lines.map((l) => [l.sac, l.taxStatus])).toEqual([['', 'PURE_AGENT'], ['998599', 'EXPORT']]);
    expect(inv.lines[0]!.description).toBe('Pure agent reimbursement (product cost, as per seller invoice)');
    expect(inv.charged).toEqual(payment.amount);
  });

  it('is only ever issued once per payment; numbers are sequential across payments and restart each financial year', async () => {
    const a = await setup();
    await recordPayment(a.deps, a.payment.id, { status: 'PAID' }, ADMIN);
    const again = await issueInvoiceForPayment(a.deps, await a.deps.repos.payments.getOrThrow(a.payment.id));
    expect(again.invoiceNumber).toBe('RL/26-27/E/00001');
    expect((await a.deps.repos.invoices.listAll()).items).toHaveLength(1);
    expect(await a.deps.repos.invoices.nextSequence('2026-27', 'E')).toBe(2); // the counter moved once, by the first invoice
    expect(await a.deps.repos.invoices.nextSequence('2026-27', 'D')).toBe(1); // domestic invoices have their own series
    expect(await a.deps.repos.invoices.nextSequence('2027-28', 'E')).toBe(1); // a new year starts again at 1
  });

  it('charges IGST for an Indian customer in another state and CGST + SGST in the supplier’s state', async () => {
    const inter = await setup({ country: 'IN', currency: 'INR', region: 'Maharashtra' });
    await recordPayment(inter.deps, inter.payment.id, { status: 'PAID' }, ADMIN);
    const i = (await inter.deps.repos.invoices.get(inter.payment.id))!;
    expect(i).toMatchObject({ supply: 'INTER_STATE', taxBasis: 'QUOTATION_TAX_LINES', placeOfSupply: '27-Maharashtra', invoiceNumber: 'RL/26-27/D/00001', series: 'D' });
    expect(i.lutNumber).toBeUndefined();
    expect(i.totals.igst).toBeGreaterThan(0);
    expect(i.totals.cgst).toBe(0);

    const intra = await setup({ country: 'IN', currency: 'INR', region: 'Kerala' });
    await recordPayment(intra.deps, intra.payment.id, { status: 'PAID' }, ADMIN);
    const j = (await intra.deps.repos.invoices.get(intra.payment.id))!;
    expect(j).toMatchObject({ supply: 'INTRA_STATE', placeOfSupply: '32-Kerala' });
    expect(j.totals.igst).toBe(0);
    expect(j.totals.cgst + j.totals.sgst).toBeGreaterThan(0);
    expect(Math.abs(j.totals.cgst - j.totals.sgst)).toBeLessThanOrEqual(j.lines.length);
    expect(j.totals.total).toBe((await intra.deps.repos.orders.getOrThrow(intra.payment.orderId)).baseAmountInr);
  });

  it('uses the tax the quotation charged, when it has any: on the fee only (the product cost is a pure agent reimbursement)', async () => {
    const { deps, payment, q } = await setup({ taxes: true, country: 'IN', currency: 'INR', region: 'Maharashtra' });
    const quoted = await deps.repos.quotations.getOrThrow(q.id);
    const fee = quoted.lines.find((l) => l.code === 'SERVICE_FEE')!.amount;
    expect(quoted.lines.find((l) => l.code === 'TAX')!.amount).toBe(Math.round(fee * 0.18));
    await recordPayment(deps, payment.id, { status: 'PAID' }, ADMIN);
    const inv = (await deps.repos.invoices.get(payment.id))!;
    expect(inv.taxBasis).toBe('QUOTATION_TAX_LINES');
    expect(inv.totals.igst).toBe(Math.round(fee * 0.18));
    // The product cost is a pure agent reimbursement: outside the taxable value, inside the invoice value.
    expect(inv.totals.taxable).toBe(fee);
    expect(inv.totals.taxable + inv.totals.igst + (inv.totals.reimbursements ?? 0)).toBe(inv.totals.total);
    expect(inv.totals.total).toBe((await deps.repos.orders.getOrThrow(payment.orderId)).baseAmountInr);
  });

  it('a quotation for a customer abroad charges no GST on exported fees', async () => {
    const { deps, q } = await setup({ taxes: true });
    expect((await deps.repos.quotations.getOrThrow(q.id)).lines.find((l) => l.code === 'TAX')!.amount).toBe(0);
  });

  it('is not issued without GST details; the payment still succeeds, and the invoice is issued on request once they are set', async () => {
    const { deps, payment } = await setup({ gst: null });
    await recordPayment(deps, payment.id, { status: 'PAID' }, ADMIN);
    expect((await deps.repos.payments.getOrThrow(payment.id)).status).toBe('PAID');
    expect(await deps.repos.invoices.get(payment.id)).toBeUndefined();
    await expect(customerInvoice(deps, 'u1', payment.id)).rejects.toMatchObject({ statusCode: 409, code: 'GST_NOT_CONFIGURED' });
    expect((await getPublicConfig(deps)).invoicesEnabled).toBe(false);
    const cfg = await deps.repos.config.get();
    await updateConfig(deps, { expectedVersion: cfg.version, gst: GST }, ADMIN);
    expect((await getPublicConfig(deps)).invoicesEnabled).toBe(true);
    const file = await customerInvoice(deps, 'u1', payment.id);
    expect(file.invoiceNumber).toBe('RL/26-27/E/00001');
  });

  it('is not available for unpaid payments, or to other customers', async () => {
    const { deps, payment } = await setup();
    await expect(customerInvoice(deps, 'u1', payment.id)).rejects.toMatchObject({ statusCode: 404 });
    await recordPayment(deps, payment.id, { status: 'PAID' }, ADMIN);
    await customer(deps, 'u2');
    await expect(customerInvoice(deps, 'u2', payment.id)).rejects.toMatchObject({ statusCode: 404 });
    expect((await customerInvoice(deps, 'u1', payment.id)).contentType).toBe('application/pdf');
  });

  it('renders a PDF with the supplier, GSTIN, customer, place of supply, SAC codes, totals and amount in words', async () => {
    const { deps, payment } = await setup();
    await recordPayment(deps, payment.id, { status: 'PAID' }, ADMIN);
    const inv = (await deps.repos.invoices.get(payment.id))!;
    const s = text(buildInvoicePdf(inv));
    expect(s.startsWith('%PDF-1.4')).toBe(true);
    for (const needle of ['EXPORT INVOICE', 'RL/26-27/E/00001', 'ROOTSLOCKER GLOBAL PRIVATE LIMITED', 'GSTIN: 32AAAAA0000A1ZB', 'Place of supply', '96-Other Countries \\(Japan\\)', 'Export, zero-rated under LUT', '998599', 'Indian Rupees', 'SUPPLY MEANT FOR EXPORT UNDER BOND OR LETTER OF UNDERTAKING WITHOUT PAYMENT OF INTEGRATED TAX', 'LUT ARN LUT-2026-1', 'Destination country: Japan', 'Pure agent reimbursement \\(product cost, as per seller invoice\\)', 'Bank: Example Bank', 'Zero-rated export of services']) expect(s, needle).toContain(needle);
    expect(s).toMatch(/ cm /); // the logo is drawn
    const file = await adminInvoiceFile(deps, inv.id);
    expect(file.filename).toBe('RootsLocker-invoice-RL-26-27-E-00001.pdf');
    expect((await listInvoices(deps)).items.map((i) => i.invoiceNumber)).toEqual(['RL/26-27/E/00001']);
  });

  it('shows CGST and SGST columns for an intra-state invoice', async () => {
    const { deps, payment } = await setup({ country: 'IN', currency: 'INR', region: 'Kerala' });
    await recordPayment(deps, payment.id, { status: 'PAID' }, ADMIN);
    const s = text(buildInvoicePdf((await deps.repos.invoices.get(payment.id))!));
    expect(s).toContain('CGST');
    expect(s).toContain('SGST');
    expect(s).toContain('Intra-state supply');
  });
});

describe('GST settings validation', () => {
  it('rejects an invalid GSTIN, a mismatched state code and a long prefix', async () => {
    const { deps } = testDeps();
    await expect(updateConfig(deps, { expectedVersion: 0, gst: { ...GST, gstin: '32AAAAA0000A1ZC' } }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
    await expect(updateConfig(deps, { expectedVersion: 0, gst: { ...GST, stateCode: '27' } }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
    await expect(updateConfig(deps, { expectedVersion: 0, gst: { ...GST, invoicePrefix: 'ROOTS' } }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
    await expect(updateConfig(deps, { expectedVersion: 0, gst: { ...GST, sacByCode: { DEFAULT: 'abc' } } }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
    const ok = await updateConfig(deps, { expectedVersion: 0, gst: GST }, ADMIN);
    expect(ok.gst.gstin).toBe('32AAAAA0000A1ZB');
  });
});

describe('courier master data', () => {
  it('starts with the default couriers and shows only enabled ones publicly', async () => {
    const { deps } = testDeps();
    expect((await deps.repos.config.get()).couriers.map((c) => c.name)).toEqual(DEFAULT_COURIERS.map((c) => c.name));
    const list = DEFAULT_COURIERS.map((c) => (c.code === 'DTDC' ? { ...c, enabled: false } : c));
    await updateConfig(deps, { expectedVersion: 0, couriers: list }, ADMIN);
    expect((await getPublicConfig(deps)).couriers.map((c) => c.code)).not.toContain('DTDC');
  });

  it('validates the list: unique codes and names, a tracking link with {{tracking}}, at least one courier', async () => {
    const { deps } = testDeps();
    const base = { code: 'SPEED', name: 'Speed Couriers', enabled: true };
    await expect(updateConfig(deps, { expectedVersion: 0, couriers: [] }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
    await expect(updateConfig(deps, { expectedVersion: 0, couriers: [base, { ...base, name: 'Other' }] }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
    await expect(updateConfig(deps, { expectedVersion: 0, couriers: [base, { ...base, code: 'SPEED2' }] }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
    await expect(updateConfig(deps, { expectedVersion: 0, couriers: [{ ...base, trackingUrl: 'http://x.example/{{tracking}}' }] }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
    await expect(updateConfig(deps, { expectedVersion: 0, couriers: [{ ...base, trackingUrl: 'https://x.example/track' }] }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
    await expect(updateConfig(deps, { expectedVersion: 0, couriers: [{ ...base, code: 'bad code!' }] }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
    const ok = await updateConfig(deps, { expectedVersion: 0, couriers: [{ ...base, trackingUrl: 'https://x.example/t/{{tracking}}' }] }, ADMIN);
    expect(ok.couriers).toEqual([{ ...base, trackingUrl: 'https://x.example/t/{{tracking}}' }]);
  });

  it('packages accept couriers from the list (by code or name) and refuse others, including disabled ones', async () => {
    const { deps } = testDeps();
    await customer(deps, 'u1');
    const list = [...DEFAULT_COURIERS.map((c) => (c.code === 'DTDC' ? { ...c, enabled: false } : c)), { code: 'SPEED', name: 'Speed Couriers', enabled: true }];
    await updateConfig(deps, { expectedVersion: 0, couriers: list }, ADMIN);
    const pkg = (courier: string) => ({ packages: [{ seller: 'S', productDescription: 'Kurta', packageCount: 1, courier }] });
    expect((await registerExpectedPackages(deps, 'u1', pkg('SPEED'), actor('u1'))).items[0]!.courier).toBe('SPEED');
    expect((await registerExpectedPackages(deps, 'u1', pkg('speed couriers'), actor('u1'))).items[0]!.courier).toBe('SPEED');
    expect((await registerExpectedPackages(deps, 'u1', pkg('Blue Dart'), actor('u1'))).items[0]!.courier).toBe('BLUE_DART');
    await expect(registerExpectedPackages(deps, 'u1', pkg('DTDC'), actor('u1'))).rejects.toThrow(/courier from the list/);
    await expect(registerExpectedPackages(deps, 'u1', pkg('Pigeon Post'), actor('u1'))).rejects.toThrow(/courier from the list/);
  });
});

describe('pending invoices: retry, alert, status and backfill', () => {
  const ALERT = ['ops@rootslocker.com'];
  async function paidWithoutGst() {
    const t = await setup({ gst: null });
    const cfg = await t.deps.repos.config.get();
    await updateConfig(t.deps, { expectedVersion: cfg.version, enquiryAlertEmails: ALERT }, ADMIN);
    await recordPayment(t.deps, t.payment.id, { status: 'PAID' }, ADMIN);
    return t;
  }

  it('a payment made before GST is set up shows as pending (with the reason), then as issued', async () => {
    const { deps, payment } = await paidWithoutGst();
    expect((await invoiceStates(deps, 'u1', [payment.id])).get(payment.id)).toEqual({ status: 'PENDING', reason: 'GST_NOT_CONFIGURED' });
    const listed = (await listCustomerPayments(deps, 'u1')).find((p) => p.id === payment.id)!;
    expect(listed.invoice).toEqual({ status: 'PENDING', reason: 'GST_NOT_CONFIGURED' });
    const cfg = await deps.repos.config.get();
    await updateConfig(deps, { expectedVersion: cfg.version, gst: GST }, ADMIN);
    const after = (await listCustomerPayments(deps, 'u1')).find((p) => p.id === payment.id)!;
    expect(after.invoice).toEqual({ status: 'ISSUED', invoiceNumber: 'RL/26-27/E/00001' });
  });

  it('saving the GST settings issues every waiting invoice at once, in order and without reusing a number', async () => {
    const a = await paidWithoutGst();
    expect(await a.deps.repos.invoices.get(a.payment.id)).toBeUndefined();
    const cfg = await a.deps.repos.config.get();
    await updateConfig(a.deps, { expectedVersion: cfg.version, gst: GST }, ADMIN);
    expect((await a.deps.repos.invoices.get(a.payment.id))?.invoiceNumber).toBe('RL/26-27/E/00001');
    expect((await retryPendingInvoices(a.deps)).pending).toEqual([]); // nothing left, and running again changes nothing
    expect((await a.deps.repos.invoices.listAll()).items).toHaveLength(1);
  });

  it('staff are e-mailed when the payment is made, and again each day the job finds it still missing', async () => {
    const { deps, email, payment, advance } = await paidWithoutGst();
    const alerts = () => email.outbox.filter((m) => m.subject.includes('no GST invoice'));
    // At payment time: one e-mail naming the payment and what to fix.
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]).toMatchObject({ to: 'ops@rootslocker.com' });
    expect(alerts()[0]!.text).toContain(payment.paymentId);
    expect(alerts()[0]!.text).toContain('Admin → Configuration → GST');
    // The same day's job reports it but does not send a second e-mail.
    const same = await retryPendingInvoices(deps);
    expect(same).toMatchObject({ ready: false, issued: [], alerted: 0 });
    expect(same.pending).toEqual([payment.paymentId]);
    expect(alerts()).toHaveLength(1);
    // The next day's job reminds again, while it is still broken.
    advance(1);
    expect(await retryPendingInvoices(deps)).toMatchObject({ alerted: 1 });
    expect(alerts()).toHaveLength(2);
  });

  it('a dry run changes nothing and sends nothing', async () => {
    const { deps, email, payment } = await paidWithoutGst();
    const cfg = await deps.repos.config.get();
    await deps.repos.config.save({ ...cfg, gst: { ...cfg.gst, ...GST }, version: cfg.version + 1 }, cfg.version); // GST is ready, written directly so nothing is backfilled
    email.outbox.length = 0;
    const dry = await retryPendingInvoices(deps, { apply: false });
    expect(dry).toMatchObject({ ready: true, pending: [payment.paymentId], issued: [], failed: [] });
    expect(await deps.repos.invoices.get(payment.id)).toBeUndefined();
    expect(email.outbox.filter((m) => m.subject.includes('no GST invoice'))).toHaveLength(0);
    expect((await retryPendingInvoices(deps)).issued).toEqual([payment.paymentId]);
  });

  it('a failure other than missing GST settings is also reported, and does not undo the payment', async () => {
    const { deps, email, payment, advance } = await paidWithoutGst();
    const cfg = await deps.repos.config.get();
    await deps.repos.config.save({ ...cfg, gst: { ...cfg.gst, ...GST }, version: cfg.version + 1 }, cfg.version);
    const boom = deps.repos.invoices.createAll.bind(deps.repos.invoices);
    deps.repos.invoices.createAll = async () => { throw new Error('storage unavailable'); };
    advance(1); // a new day, so the alert is not held back by the one sent at payment time
    email.outbox.length = 0;
    const r = await retryPendingInvoices(deps);
    expect(r.failed).toEqual([{ paymentId: payment.paymentId, id: payment.id, reason: 'storage unavailable' }]);
    expect(email.outbox.find((m) => m.subject.includes('no GST invoice'))!.text).toContain('storage unavailable');
    expect((await deps.repos.payments.getOrThrow(payment.id)).status).toBe('PAID');
    deps.repos.invoices.createAll = boom;
    expect((await retryPendingInvoices(deps)).issued).toEqual([payment.paymentId]);
  });

  it('a test payment produces an invoice automatically when GST is set up', async () => {
    const { deps, payment } = await setup();
    await recordPayment(deps, payment.id, { status: 'PAID' }, ADMIN);
    expect((await listCustomerPayments(deps, 'u1')).find((p) => p.id === payment.id)!.invoice).toMatchObject({ status: 'ISSUED' });
  });
});

describe('payments link to their related records', () => {
  it('lists the quotation and the shopping request a payment is for, and the ids to open them', async () => {
    const { deps, payment, q } = await setup();
    const p = (await listCustomerPayments(deps, 'u1')).find((x) => x.id === payment.id)!;
    expect(p.related.quotation).toEqual({ id: q.id, number: q.quotationNumber });
    expect(p.related.shoppingRequest?.number).toMatch(/^SR-/);
    expect(p.order).toMatchObject({ quotationId: q.id, subjectType: 'SHOPPING_REQUEST' });
  });
});

describe('clearing test data', () => {
  const pkg = { packages: [{ seller: 'S', productDescription: 'Kurta', packageCount: 2, courier: 'DTDC' }] };
  async function withTestData() {
    const t = await setup({ gst: null });
    await registerExpectedPackages(t.deps, 'u1', pkg, actor('u1'));
    await customer(t.deps, 'u2');
    await registerExpectedPackages(t.deps, 'u2', pkg, actor('u2')); // another customer's data must never be touched
    return t;
  }

  it('a dry run lists everything and changes nothing', async () => {
    const { deps } = await withTestData();
    const r = await clearTestData(deps, { userIds: ['u1'] });
    expect(r.apply).toBe(false);
    expect(r.items.length).toBeGreaterThan(0);
    expect(r.orders).toHaveLength(1);
    expect(r.payments).toHaveLength(1);
    expect(r.quotations).toHaveLength(1);
    expect((await deps.repos.items.listAllByOwner('u1')).length).toBe(r.items.length);
    expect(await deps.repos.orders.listAllByOwner('u1')).toHaveLength(1);
  });

  it('--apply deletes the named account\'s items, orders, payments and quotations, and only theirs', async () => {
    const { deps } = await withTestData();
    const u2Items = (await deps.repos.items.listAllByOwner('u2')).length;
    const r = await clearTestData(deps, { userIds: ['u1'], apply: true });
    expect(await deps.repos.items.listAllByOwner('u1')).toEqual([]);
    expect(await deps.repos.orders.listAllByOwner('u1')).toEqual([]);
    expect(await deps.repos.payments.listAllByOwner('u1')).toEqual([]);
    expect(await deps.repos.quotations.listAllByOwner('u1')).toEqual([]);
    expect((await deps.repos.items.listAllByOwner('u2')).length).toBe(u2Items);
    expect(await deps.repos.users.get('u1')).toBeDefined(); // the account itself stays
    expect(r.items.length).toBeGreaterThan(0);
    expect((await deps.repos.audit.forEntity('TEST_DATA', 'clear')).some((a) => a.action === 'test_data.cleared')).toBe(true);
  });

  it('can clear just items or just orders', async () => {
    const { deps } = await withTestData();
    await clearTestData(deps, { userIds: ['u1'], targets: ['items'], apply: true });
    expect(await deps.repos.items.listAllByOwner('u1')).toEqual([]);
    expect(await deps.repos.orders.listAllByOwner('u1')).toHaveLength(1);
  });

  it('also clears quotations that never became an order, shopping requests and the shopping list', async () => {
    const { deps, q } = await withTestData();
    // a second quotation + request with no order, and a shopping-list entry
    const sr = await createShoppingRequest(deps, 'u1', { items: [{ productName: 'Shawl', quantity: 1 }] }, actor('u1'));
    await adminUpdateRequest(deps, sr.id, { expectedVersion: 1, status: 'REVIEWING' }, ADMIN);
    const q2 = await createQuotation(deps, { subjectType: 'SHOPPING_REQUEST', subjectId: sr.id, pricing: { productValueInr: 100_000, applyServiceFee: true }, displayCurrency: 'INR' }, ADMIN);
    await addListItem(deps, 'u1', { productName: 'Tea', quantity: 1 }, [{ kind: 'customer', userId: 'u1' }]);
    const dry = await clearTestData(deps, { userIds: ['u1'] });
    expect(dry.quotations.map((x) => x.id).sort()).toEqual([q.id, q2.id].sort());
    expect(dry.shoppingRequests.length).toBeGreaterThanOrEqual(2);
    expect(dry.shoppingList).toHaveLength(1);
    await clearTestData(deps, { userIds: ['u1'], apply: true });
    expect(await deps.repos.quotations.listAllByOwner('u1')).toEqual([]);
    expect(await deps.repos.shoppingRequests.listAllByOwner('u1')).toEqual([]);
    expect(await deps.repos.shoppingList.listAllByOwner('u1')).toEqual([]);
  });

  it('with orders left alone, quotations and requests that orders use are kept (and say why)', async () => {
    const { deps, q } = await withTestData();
    const r = await clearTestData(deps, { userIds: ['u1'], targets: ['quotations', 'shopping-requests'], apply: true });
    expect(r.quotations).toEqual([]);
    expect(r.quotationsKept[0]).toMatchObject({ id: q.id });
    expect(r.quotationsKept[0]!.reason).toMatch(/used by order/);
    expect(await deps.repos.quotations.listAllByOwner('u1')).toHaveLength(1);
  });

  it('keeps an order that has a GST invoice (and says why), unless asked', async () => {
    const t = await setup(); // GST set up: the payment gets an invoice
    await recordPayment(t.deps, t.payment.id, { status: 'PAID' }, ADMIN);
    const kept = await clearTestData(t.deps, { userIds: ['u1'], apply: true });
    expect(kept.orders).toEqual([]);
    expect(kept.ordersKept[0]!.reason).toContain('GST invoice RL/26-27/E/00001');
    expect(await t.deps.repos.orders.listAllByOwner('u1')).toHaveLength(1);
    expect(await t.deps.repos.invoices.get(t.payment.id)).toBeDefined();
    const all = await clearTestData(t.deps, { userIds: ['u1'], apply: true, includeInvoiced: true });
    expect(all.invoices).toHaveLength(1);
    expect(await t.deps.repos.invoices.get(t.payment.id)).toBeUndefined();
    expect(await t.deps.repos.orders.listAllByOwner('u1')).toEqual([]);
  });

  it('refuses in production, without named accounts, and for an unknown account', async () => {
    const { deps } = await withTestData();
    await expect(clearTestData({ ...deps, settings: { ...deps.settings, stage: 'production' } }, { userIds: ['u1'], apply: true })).rejects.toThrow(/production/);
    await expect(clearTestData(deps, { userIds: [] })).rejects.toThrow(/Name the accounts/);
    await expect(clearTestData(deps, { userIds: ['nobody'] })).rejects.toThrow(/No account/);
    expect(await deps.repos.orders.listAllByOwner('u1')).toHaveLength(1);
  });
});
