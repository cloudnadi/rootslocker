import { describe, expect, it } from 'vitest';
import { DEFAULT_COURIERS } from '@rootslocker/shared';
import { createAddress } from '../services/profile';
import { getPublicConfig, updateConfig } from '../services/config';
import { adminInvoiceFile, buildInvoicePdf, customerInvoice, issueInvoiceForPayment, listInvoices } from '../services/invoices';
import { registerExpectedPackages } from '../services/locker';
import { recordPayment } from '../services/payments';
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
  await customer(t.deps, 'u1', country, currency);
  if (opts.region) await createAddress(t.deps, 'u1', { type: 'SHIPPING', name: 'A', line1: '1 Main Road', city: 'Pune', region: opts.region, postalCode: '411001', country: 'IN', phone: '+91 90000 00000' });
  const sr = await createShoppingRequest(t.deps, 'u1', { items: [{ productName: 'Saree', quantity: 1 }] }, actor('u1'));
  await adminUpdateRequest(t.deps, sr.id, { expectedVersion: 1, status: 'REVIEWING' }, ADMIN);
  const q = await createQuotation(t.deps, { subjectType: 'SHOPPING_REQUEST', subjectId: sr.id, pricing: { productValueInr: 850_000, applyServiceFee: true, ...(opts.taxes ? { taxes: [{ label: 'GST 18%', ratePct: 18 }] } : {}) }, displayCurrency: currency }, ADMIN);
  await sendQuotation(t.deps, q.id, ADMIN);
  const total = (await t.deps.repos.quotations.getOrThrow(q.id)).totalDisplay;
  const { payment } = await approveQuotation(t.deps, 'u1', q.id, { confirm: true, acceptTerms: true, expectedTotal: total, expectedCurrency: currency }, actor('u1'));
  return { ...t, payment, q };
}

describe('GST invoices', () => {
  it('is issued when a payment is marked paid, with a sequential number and the right export treatment', async () => {
    const { deps, payment } = await setup();
    expect(await deps.repos.invoices.get(payment.id)).toBeUndefined(); // not paid yet
    await recordPayment(deps, payment.id, { status: 'PAID' }, ADMIN);
    const inv = (await deps.repos.invoices.get(payment.id))!;
    expect(inv).toMatchObject({ invoiceNumber: 'RL/26-27/000001', financialYear: '2026-27', status: 'ISSUED', supply: 'EXPORT', placeOfSupply: 'Outside India', taxBasis: 'ZERO_RATED_EXPORT', lutNumber: 'LUT-2026-1', notes: 'Bank: Example Bank, A/c 0000' });
    expect(inv.supplier).toMatchObject({ gstin: '32AAAAA0000A1ZB', stateCode: '32', legalName: 'ROOTSLOCKER GLOBAL PRIVATE LIMITED' });
    expect(inv.customer).toMatchObject({ country: 'JP' });
    expect(inv.totals.igst + inv.totals.cgst + inv.totals.sgst).toBe(0);
    const order = await deps.repos.orders.getOrThrow(payment.orderId);
    expect(inv.totals.total).toBe(order.baseAmountInr); // always adds up to what was paid
    expect(inv.lines.map((l) => l.sac)).toEqual(['998599', '998599']);
    expect(inv.charged).toEqual(payment.amount);
  });

  it('is only ever issued once per payment; numbers are sequential across payments and restart each financial year', async () => {
    const a = await setup();
    await recordPayment(a.deps, a.payment.id, { status: 'PAID' }, ADMIN);
    const again = await issueInvoiceForPayment(a.deps, await a.deps.repos.payments.getOrThrow(a.payment.id));
    expect(again.invoiceNumber).toBe('RL/26-27/000001');
    expect((await a.deps.repos.invoices.listAll()).items).toHaveLength(1);
    expect(await a.deps.repos.invoices.nextSequence('2026-27')).toBe(2); // the counter moved once, by the first invoice
    expect(await a.deps.repos.invoices.nextSequence('2027-28')).toBe(1); // a new year starts again at 1
  });

  it('charges IGST for an Indian customer in another state and CGST + SGST in the supplier’s state', async () => {
    const inter = await setup({ country: 'IN', currency: 'INR', region: 'Maharashtra' });
    await recordPayment(inter.deps, inter.payment.id, { status: 'PAID' }, ADMIN);
    const i = (await inter.deps.repos.invoices.get(inter.payment.id))!;
    expect(i).toMatchObject({ supply: 'INTER_STATE', taxBasis: 'INCLUSIVE_RATES', placeOfSupply: '27-Maharashtra' });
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

  it('uses the tax the quotation charged, when it has any', async () => {
    const { deps, payment } = await setup({ taxes: true });
    await recordPayment(deps, payment.id, { status: 'PAID' }, ADMIN);
    const inv = (await deps.repos.invoices.get(payment.id))!;
    expect(inv.taxBasis).toBe('QUOTATION_TAX_LINES');
    expect(inv.totals.igst).toBeGreaterThan(0);
    expect(inv.totals.taxable + inv.totals.igst).toBe(inv.totals.total);
    expect(inv.totals.total).toBe((await deps.repos.orders.getOrThrow(payment.orderId)).baseAmountInr);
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
    expect(file.invoiceNumber).toBe('RL/26-27/000001');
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
    for (const needle of ['TAX INVOICE', 'RL/26-27/000001', 'ROOTSLOCKER GLOBAL PRIVATE LIMITED', 'GSTIN: 32AAAAA0000A1ZB', 'Place of supply', 'Outside India', 'Export of services', '998599', 'Indian Rupees', 'Letter of Undertaking \\(LUT\\): LUT-2026-1', 'Bank: Example Bank', 'Zero-rated export of services']) expect(s, needle).toContain(needle);
    expect(s).toMatch(/ cm /); // the logo is drawn
    const file = await adminInvoiceFile(deps, inv.id);
    expect(file.filename).toBe('RootsLocker-invoice-RL-26-27-000001.pdf');
    expect((await listInvoices(deps)).items.map((i) => i.invoiceNumber)).toEqual(['RL/26-27/000001']);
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
