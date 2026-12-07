import { describe, expect, it } from 'vitest';
import { updateConfig } from '../services/config';
import { recordPayment } from '../services/payments';
import { approveQuotation, createQuotation, sendQuotation } from '../services/quotations';
import { adminUpdateRequest, createShoppingRequest } from '../services/shopping';
import { CORRECT_GSTIN, run } from '../scripts/fix-invoice-gstin';
import { ADMIN, customer, testDeps } from './helpers';

const actor = (id: string) => ({ type: 'CUSTOMER' as const, id });
const WRONG = '32AAAAA0000A1ZB';
const GST = { gstin: WRONG, stateCode: '32', invoicePrefix: 'RL', defaultRatePct: 18, rateByCode: {}, sacByCode: { DEFAULT: '998599' }, exportZeroRated: true };

async function paidInvoice() {
  const t = testDeps('2026-11-08T09:00:00.000Z');
  await updateConfig(t.deps, { expectedVersion: 0, gst: GST, business: { legalName: 'ROOTSLOCKER GLOBAL PRIVATE LIMITED', registeredAddress: '12 Example Road, Kochi', supportEmail: 'support@rootslocker.com', grievanceOfficerName: 'G', grievanceOfficerEmail: 'g@rootslocker.com', jurisdiction: 'Kochi' } }, ADMIN);
  await customer(t.deps, 'u1', 'JP', 'JPY');
  const sr = await createShoppingRequest(t.deps, 'u1', { items: [{ productName: 'Saree', quantity: 1 }] }, actor('u1'));
  await adminUpdateRequest(t.deps, sr.id, { expectedVersion: 1, status: 'REVIEWING' }, ADMIN);
  const q = await createQuotation(t.deps, { subjectType: 'SHOPPING_REQUEST', subjectId: sr.id, pricing: { productValueInr: 850_000, applyServiceFee: true } }, ADMIN);
  await sendQuotation(t.deps, q.id, ADMIN);
  const total = (await t.deps.repos.quotations.getOrThrow(q.id)).totalDisplay;
  const { payment } = await approveQuotation(t.deps, 'u1', q.id, { confirm: true, acceptTerms: true, expectedTotal: total, expectedCurrency: 'INR' }, actor('u1'));
  await recordPayment(t.deps, payment.id, { status: 'PAID' }, ADMIN);
  return { ...t, payment };
}

const io = () => {
  const lines: string[] = [];
  return { lines, io: { out: (l = '') => void lines.push(l), ask: async () => CORRECT_GSTIN, env: {} } };
};

describe('invoices:fix-gstin', () => {
  it('a dry run lists what would change and changes nothing', async () => {
    const { deps, payment } = await paidInvoice();
    const { lines, io: i } = io();
    await run(deps, ['--by', 'me@rootslocker.com'], i);
    expect(lines.join('\n')).toMatch(/1 with a different supplier GSTIN/);
    expect((await deps.repos.invoices.get(payment.id))!.supplier.gstin).toBe(WRONG);
    expect((await deps.repos.config.get()).gst.gstin).toBe(WRONG);
  });

  it('corrects the GST settings and the issued invoice, keeps the number and audits it', async () => {
    const { deps, payment } = await paidInvoice();
    const before = (await deps.repos.invoices.get(payment.id))!;
    await run(deps, ['--by', 'me@rootslocker.com', '--reason', 'GSTIN entered wrongly', '--apply'], io().io);
    const after = (await deps.repos.invoices.get(payment.id))!;
    expect(after.supplier).toMatchObject({ gstin: CORRECT_GSTIN, stateCode: '32' });
    expect(after.invoiceNumber).toBe(before.invoiceNumber);
    expect(after.totals).toEqual(before.totals);
    expect((await deps.repos.config.get()).gst.gstin).toBe(CORRECT_GSTIN);
    expect((await deps.repos.audit.forEntity('INVOICE', after.id)).map((a) => a.action)).toContain('invoice.supplier_gstin_corrected');
    const { lines, io: i } = io();
    await run(deps, ['--by', 'me@rootslocker.com'], i); // running again finds nothing
    expect(lines.join('\n')).toMatch(/Nothing to fix/);
  });

  it('refuses an invalid GSTIN, a missing reason and an unconfirmed apply', async () => {
    const { deps, payment } = await paidInvoice();
    await expect(run(deps, ['--by', 'me@rootslocker.com', '--gstin', '32AAQCR4888L1ZX'], io().io)).rejects.toThrow(/not a valid GSTIN/);
    await expect(run(deps, ['--by', 'me@rootslocker.com', '--apply'], io().io)).rejects.toThrow(/--reason/);
    await run(deps, ['--by', 'me@rootslocker.com', '--reason', 'x', '--apply'], { ...io().io, ask: async () => 'no' });
    expect((await deps.repos.invoices.get(payment.id))!.supplier.gstin).toBe(WRONG);
  });
});
