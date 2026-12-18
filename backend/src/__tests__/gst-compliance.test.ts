/**
 * GST compliance scenarios that need the whole invoice flow (review of Dec 2026): invoice split, coupon apportioning,
 * financial-year reset, concurrent issue and the export invoice's mandatory wording. Several fail against the current
 * code on purpose: they mark the gaps listed in docs/gst-compliance-review.md. The pure rules are in
 * shared/src/__tests__/gst-compliance.test.ts.
 */
import { describe, expect, it } from 'vitest';
import type { Invoice, InvoiceLine } from '@rootslocker/shared';
import { createOffer } from '../benefits';
import { updateConfig } from '../services/config';
import type { Deps } from '../services/context';
import { buildInvoicePdf, issueInvoiceForPayment } from '../services/invoices';
import { recordPayment } from '../services/payments';
import { approveQuotation, createQuotation, sendQuotation } from '../services/quotations';
import { adminUpdateRequest, createShoppingRequest } from '../services/shopping';
import { ADMIN, addShippingAddress, customer, testDeps } from './helpers';

const actor = (id: string) => ({ type: 'CUSTOMER' as const, id });
const GST = { gstin: '32AAQCR4888L1ZJ', stateCode: '32', invoicePrefix: 'RL', defaultRatePct: 18, rateByCode: {}, sacByCode: { DEFAULT: '998599' }, exportZeroRated: true, lutNumber: 'AD320000000000X' };
const WELCOME = { name: 'Welcome offer', code: 'WELCOMEHOME', automatic: false, benefit: { type: 'PERCENT', percent: 10, maxDiscountInr: 50_000 } };
const EXPORT_ENDORSEMENT = 'SUPPLY MEANT FOR EXPORT UNDER BOND OR LETTER OF UNDERTAKING WITHOUT PAYMENT OF INTEGRATED TAX';

const PRODUCT = 850_000;
const STORAGE = 25_000; // 5 days

/** A Personal Shopper order: product cost + fee + 5 days storage + repacking + carrier, with GST at 18% as quoted. */
async function scenarioA(opts: { now?: string; country?: string; region?: string; coupon?: boolean; autoGst?: boolean } = {}) {
  const t = testDeps(opts.now ?? '2026-12-10T09:00:00.000Z');
  const country = opts.country ?? 'US';
  await updateConfig(t.deps, { expectedVersion: 0, gst: GST, business: { legalName: 'ROOTSLOCKER GLOBAL PRIVATE LIMITED', registeredAddress: 'Kozhikode, Kerala', supportEmail: 'support@rootslocker.com', grievanceOfficerName: 'G', grievanceOfficerEmail: 'g@rootslocker.com', jurisdiction: 'Kozhikode' } }, ADMIN);
  await customer(t.deps, 'u1', country, 'INR', opts.region ? { region: opts.region, country } : true);
  await addShippingAddress(t.deps, 'u1', country);
  if (opts.coupon) await createOffer(t.deps, WELCOME as never, ADMIN);
  const sr = await createShoppingRequest(t.deps, 'u1', { items: [{ productName: 'Saree', quantity: 1 }] }, actor('u1'));
  await adminUpdateRequest(t.deps, sr.id, { expectedVersion: 1, status: 'REVIEWING' }, ADMIN);
  const created = await createQuotation(t.deps, {
    subjectType: 'SHOPPING_REQUEST',
    subjectId: sr.id,
    pricing: { productValueInr: PRODUCT, applyServiceFee: true, storageFeeInr: STORAGE, repack: true, internationalShippingInr: 400_000, ...(opts.autoGst ? {} : { taxes: [{ label: 'GST 18%', ratePct: 18 }] }) },
  }, ADMIN);
  await sendQuotation(t.deps, created.id, ADMIN);
  const q = await t.deps.repos.quotations.getOrThrow(created.id);
  const { order, payment } = await approveQuotation(t.deps, 'u1', q.id, { confirm: true, acceptTerms: true, expectedTotal: q.totalDisplay, expectedCurrency: 'INR', ...(opts.coupon ? { offerCode: 'WELCOMEHOME' } : {}) }, actor('u1'));
  await recordPayment(t.deps, payment.id, { status: 'PAID' }, ADMIN);
  return { ...t, q, order: await t.deps.repos.orders.getOrThrow(order.id), payment: await t.deps.repos.payments.getOrThrow(payment.id) };
}

const invoicesOf = async (deps: Deps, orderId: string) => (await deps.repos.invoices.listAll()).items.filter((i) => i.orderId === orderId);
const find = (inv: Invoice | undefined, re: RegExp) => inv?.lines.find((l) => re.test(l.description));
/** A discount shown as its own negative line, or deducted from the line it applies to. */
const discountOn = (inv: Invoice) => inv.lines.reduce((s, l) => s + (l.taxableValue < 0 ? -l.taxableValue : 0) + ((l as InvoiceLine & { discount?: number }).discount ?? 0), 0);

function expectCgstSgst(l: InvoiceLine | undefined) {
  expect(l).toBeDefined();
  const half = Math.round((l!.taxableValue * 9) / 100);
  expect(l, l!.description).toMatchObject({ taxStatus: 'INTRA_STATE', cgst: half, sgst: half, igst: 0, placeOfSupply: '32-Kerala' });
}

describe('(a) customer in the US: fee + product cost + storage + repacking + carrier', () => {
  it('produces two invoices, a domestic one and an export one under LUT, linked by the order', async () => {
    const { deps, order } = await scenarioA();
    const invoices = await invoicesOf(deps, order.id);
    expect(invoices.map((i) => i.series).sort()).toEqual(['D', 'E']);
    for (const i of invoices) expect(i.orderNumber).toBe(order.orderNumber);
    expect(invoices.find((i) => i.series === 'D')!.invoiceNumber).toBe('RL/26-27/D/00001');
    expect(invoices.find((i) => i.series === 'E')!.invoiceNumber).toBe('RL/26-27/E/00001');
  });

  it('storage and repacking are on the domestic invoice at CGST + SGST; nothing exported is on it', async () => {
    const { deps, order } = await scenarioA();
    const domestic = (await invoicesOf(deps, order.id)).find((i) => i.series === 'D');
    expect(domestic).toBeDefined();
    expectCgstSgst(find(domestic, /storage/i));
    expectCgstSgst(find(domestic, /repack/i));
    expect(domestic!.lines.some((l) => l.taxStatus === 'EXPORT' || l.taxStatus === 'PURE_AGENT')).toBe(false);
  });

  it('the export invoice has the fee and carrier zero-rated, and the product cost as a non-GST reimbursement', async () => {
    const { deps, order } = await scenarioA();
    const exp = (await invoicesOf(deps, order.id)).find((i) => i.series === 'E');
    expect(exp).toBeDefined();
    for (const re of [/fee/i, /shipping|carrier/i]) expect(find(exp, re), String(re)).toMatchObject({ taxStatus: 'EXPORT', cgst: 0, sgst: 0, igst: 0 });
    const reimbursement = exp!.lines.find((l) => l.taxStatus === 'PURE_AGENT');
    expect(reimbursement).toMatchObject({ sac: '', cgst: 0, sgst: 0, igst: 0, total: PRODUCT });
    expect(reimbursement!.description).toMatch(/^Pure agent reimbursement \(product cost, as per seller invoice\)/);
    // Excluded from the taxable value (and so from export turnover) and from the GST totals.
    const taxable = exp!.lines.filter((l) => l.taxStatus === 'EXPORT').reduce((s, l) => s + l.taxableValue, 0);
    expect(exp!.totals.taxable).toBe(taxable);
    expect(exp!.supply).toBe('EXPORT');
    expect(exp!.placeOfSupply).toMatch(/^96-Other Countries/);
  });

  it('the export invoice carries the LUT endorsement word for word', async () => {
    const { deps, order } = await scenarioA();
    const exp = (await invoicesOf(deps, order.id)).find((i) => i.series === 'E');
    expect(exp).toBeDefined();
    expect(buildInvoicePdf(exp!).toString('latin1')).toContain(EXPORT_ENDORSEMENT);
  });
});

describe('(e) WELCOMEHOME coupon on case (a)', () => {
  it('is split across both invoices in proportion to their fee lines, never on the product cost, and adds up exactly', async () => {
    const { deps, order, q } = await scenarioA({ coupon: true });
    expect(order.offer?.code).toBe('WELCOMEHOME');
    const coupon = order.offer!.discountInr;
    expect(coupon).toBeGreaterThan(0);
    const invoices = await invoicesOf(deps, order.id);
    const domestic = invoices.find((i) => i.series === 'D');
    const exp = invoices.find((i) => i.series === 'E');
    expect(domestic && exp).toBeTruthy();

    // The coupon covers the fee lines (default offer charges: fee, handling, packaging, storage).
    const fee = q.lines.find((l) => l.code === 'SERVICE_FEE')!.amount;
    const repack = q.lines.find((l) => l.code === 'PACKAGING')!.amount;
    const domesticShare = Math.round((coupon * (STORAGE + repack)) / (fee + STORAGE + repack));
    expect(Math.abs(discountOn(domestic!) - domesticShare)).toBeLessThanOrEqual(1);
    expect(discountOn(domestic!) + discountOn(exp!)).toBe(coupon);

    // None of it on the reimbursement: it still equals the seller invoice.
    expect(exp!.lines.find((l) => l.taxStatus === 'PURE_AGENT')?.total).toBe(PRODUCT);
    // GST on the domestic invoice is on the value after the discount.
    const taxable = domestic!.totals.taxable;
    expect(taxable).toBe(STORAGE + repack - discountOn(domestic!));
    expect(domestic!.totals.cgst).toBe(domestic!.totals.sgst);
    expect(domestic!.totals.cgst).toBe(domestic!.lines.reduce((s, l) => s + Math.round((l.taxableValue * 9) / 100), 0));
    // The GST on the discount came off at checkout, so the two invoices add up to what the customer paid.
    expect(order.offer!.taxReliefInr).toBeGreaterThan(0);
    expect(domestic!.totals.total + exp!.totals.total).toBe(order.baseAmountInr);
  });
});

describe('F1.8: GST added to the quotation by itself when staff give no tax line', () => {
  it('Kerala customer: GST on top, equal to what the invoice charges, so the invoice adds up to the amount paid', async () => {
    const { deps, q, order } = await scenarioA({ country: 'IN', region: 'Kerala', autoGst: true });
    const tax = q.lines.find((l) => l.code === 'TAX');
    expect(tax?.label).toBe('GST (CGST + SGST)');
    const [inv] = await invoicesOf(deps, order.id);
    expect(inv!.taxBasis).toBe('QUOTATION_TAX_LINES');
    expect(inv!.totals.cgst + inv!.totals.sgst + inv!.totals.igst).toBe(tax!.amount);
    expect(inv!.totals.total).toBe(order.baseAmountInr);
  });

  it('customer in another state: IGST on the fees, and the totals still match', async () => {
    const { deps, q, order } = await scenarioA({ country: 'IN', region: 'Maharashtra', autoGst: true });
    expect(q.lines.find((l) => l.code === 'TAX')?.label).toMatch(/IGST/);
    const [inv] = await invoicesOf(deps, order.id);
    expect(inv!.totals.igst).toBeGreaterThan(0);
    expect(inv!.totals.total).toBe(order.baseAmountInr);
  });

  it('a discount code takes its GST off too, and the invoices add up to what was paid', async () => {
    const { deps, order } = await scenarioA({ country: 'IN', region: 'Kerala', autoGst: true, coupon: true });
    expect(order.offer!.discountInr).toBeGreaterThan(0);
    expect(order.offer!.taxReliefInr).toBeGreaterThan(0);
    const invoices = await invoicesOf(deps, order.id);
    expect(invoices.reduce((s, i) => s + i.totals.total, 0)).toBe(order.baseAmountInr);
  });

  it('customer abroad: GST only on the hub services, carrier and fee as exports', async () => {
    const { deps, q, order } = await scenarioA({ country: 'US', autoGst: true });
    const tax = q.lines.find((l) => l.code === 'TAX')!;
    const invoices = await invoicesOf(deps, order.id);
    const domestic = invoices.find((i) => i.series === 'D')!;
    expect(domestic.totals.cgst + domestic.totals.sgst).toBe(tax.amount);
    expect(invoices.find((i) => i.series === 'E')!.totals.igst).toBe(0);
    expect(invoices.reduce((s, i) => s + i.totals.total, 0)).toBe(order.baseAmountInr);
  });
});

describe('(h) invoices issued on 31 March 2027 and 1 April 2027', () => {
  it('take the prefix of their financial year and the series restarts at 1 in April', async () => {
    // 31 March 2027, 23:30 in India.
    const a = await scenarioA({ now: '2027-03-31T18:00:00.000Z', country: 'IN', region: 'Kerala' });
    const march = await invoicesOf(a.deps, a.order.id);
    expect(march.map((i) => i.invoiceNumber)).toEqual(['RL/26-27/D/00001']);
    expect(march[0]!.financialYear).toBe('2026-27');

    // 1 April 2027, 00:30 in India: same store, so the counter is shared.
    a.advance(1 / 24);
    const sr = await createShoppingRequest(a.deps, 'u1', { items: [{ productName: 'Mundu', quantity: 1 }] }, actor('u1'));
    await adminUpdateRequest(a.deps, sr.id, { expectedVersion: 1, status: 'REVIEWING' }, ADMIN);
    const created = await createQuotation(a.deps, { subjectType: 'SHOPPING_REQUEST', subjectId: sr.id, pricing: { productValueInr: 100_000, applyServiceFee: true } }, ADMIN);
    await sendQuotation(a.deps, created.id, ADMIN);
    const q = await a.deps.repos.quotations.getOrThrow(created.id);
    const { payment } = await approveQuotation(a.deps, 'u1', q.id, { confirm: true, acceptTerms: true, expectedTotal: q.totalDisplay, expectedCurrency: 'INR' }, actor('u1'));
    await recordPayment(a.deps, payment.id, { status: 'PAID' }, ADMIN);
    const april = (await a.deps.repos.invoices.get(payment.id))!;
    expect(april.invoiceNumber).toBe('RL/27-28/D/00001');
    expect(april.financialYear).toBe('2027-28');
    // The date printed on the invoice is the Indian date, so it agrees with the number's financial year.
    expect(buildInvoicePdf(april).toString('latin1')).toMatch(/2027-04-01|01[-/.]04[-/.]2027|01 Apr(il)? 2027/);
  });
});

describe('numbering under concurrent requests', () => {
  it('two simultaneous requests for the same invoice give one invoice and use one number (no gap, no duplicate)', async () => {
    const t = testDeps('2026-12-10T09:00:00.000Z');
    await updateConfig(t.deps, { expectedVersion: 0, gst: GST }, ADMIN);
    await customer(t.deps, 'u1', 'IN', 'INR', { region: 'Kerala', country: 'IN' });
    const sr = await createShoppingRequest(t.deps, 'u1', { items: [{ productName: 'Saree', quantity: 1 }] }, actor('u1'));
    await adminUpdateRequest(t.deps, sr.id, { expectedVersion: 1, status: 'REVIEWING' }, ADMIN);
    const created = await createQuotation(t.deps, { subjectType: 'SHOPPING_REQUEST', subjectId: sr.id, pricing: { productValueInr: 100_000, applyServiceFee: true } }, ADMIN);
    await sendQuotation(t.deps, created.id, ADMIN);
    const q = await t.deps.repos.quotations.getOrThrow(created.id);
    const { payment } = await approveQuotation(t.deps, 'u1', q.id, { confirm: true, acceptTerms: true, expectedTotal: q.totalDisplay, expectedCurrency: 'INR' }, actor('u1'));
    // Paid without issuing (as when the webhook and the customer's download race).
    await t.deps.repos.payments.save({ ...(await t.deps.repos.payments.getOrThrow(payment.id)), status: 'PAID' });
    const paid = await t.deps.repos.payments.getOrThrow(payment.id);

    const results = await Promise.allSettled([issueInvoiceForPayment(t.deps, paid), issueInvoiceForPayment(t.deps, paid)]);
    expect(results.every((r) => r.status === 'fulfilled')).toBe(true);
    expect((await t.deps.repos.invoices.listAll()).items).toHaveLength(1);
    expect(await t.deps.repos.invoices.nextSequence('2026-27', 'D')).toBe(2); // the counter moved once
  });
});
