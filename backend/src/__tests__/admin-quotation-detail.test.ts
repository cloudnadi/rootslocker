import { describe, expect, it } from 'vitest';
import { updateConfig } from '../services/config';
import { cancelQuotation, createQuotation, getAdminQuotationDetail, sendQuotation } from '../services/quotations';
import { adminQuotationFile, buildQuotationPdf } from '../services/quotation-pdf';
import { createAddress } from '../services/profile';
import { adminUpdateItem, receivePackage } from '../services/locker';
import { adminUpdateShipment, requestConsolidation } from '../services/shipments';
import { ADMIN, customer, testDeps } from './helpers';

const actor = (id: string) => ({ type: 'CUSTOMER' as const, id });

const CARRIER = { code: 'DHL', name: 'DHL', enabled: true, volumetricDivisor: 5000, serviceLevels: [{ code: 'EXPRESS', name: 'Express' }], rateCard: [{ zone: 'JP', countries: ['JP'], baseInr: 100_000, perKgInr: 80_000, estimatedDays: { min: 3, max: 6 } }] };

async function preparingShipment() {
  const { deps, advance } = testDeps('2026-11-26T09:00:00.000Z');
  await updateConfig(deps, { expectedVersion: 0, carriers: [CARRIER] }, ADMIN);
  await customer(deps, 'u1', 'JP', 'JPY');
  const addr = await createAddress(deps, 'u1', { type: 'SHIPPING', name: 'A', line1: 'x', city: 'Tokyo', postalCode: '106-0032', country: 'JP', phone: '+81 90 0000 0000' });
  const u = await deps.repos.users.getOrThrow('u1');
  const item = await receivePackage(deps, { lockerId: u.lockerId!, noPhotosReason: 'test fixture', productName: 'Saree', weightGrams: 900, condition: 'GOOD' }, ADMIN);
  await adminUpdateItem(deps, item.id, { expectedVersion: item.version, shippingEligibility: 'ALLOWED' }, ADMIN);
  const { shipment } = (await requestConsolidation(deps, 'u1', { itemIds: [item.id], addressId: addr.id, acknowledgeWarnings: true }, actor('u1'))) as { shipment: { id: string } };
  let s = await deps.repos.shipments.getOrThrow(shipment.id);
  s = await adminUpdateShipment(deps, s.id, { expectedVersion: s.version, status: 'PREPARING' }, ADMIN);
  return { deps, s, advance };
}

describe('staff view of a quotation', () => {
  it('shows a sent quotation in full: lines, customer and who created and sent it', async () => {
    const { deps, s, advance } = await preparingShipment();
    const q = await createQuotation(deps, { subjectType: 'SHIPMENT', subjectId: s.id, pricing: { internationalShippingInr: 300_000 }, notesToCustomer: 'Packed in two boxes' }, ADMIN);
    // Audit entries in the same millisecond sort by their random id, so the history order needs distinct times.
    advance(1 / 24);
    await sendQuotation(deps, q.id, ADMIN);

    const detail = await getAdminQuotationDetail(deps, q.id);
    expect(detail.status).toBe('SENT');
    expect(detail.quotationNumber).toBe(q.quotationNumber);
    expect(detail.lines.length).toBeGreaterThan(0);
    expect(detail.totalBase).toBe(q.totalBase);
    expect(detail.notesToCustomer).toBe('Packed in two boxes');
    expect(detail.customer).toMatchObject({ userId: 'u1' });
    expect(detail.history.map((h) => h.action)).toEqual(['quotation.created', 'quotation.sent']);
    expect(detail.payment).toBeUndefined();
  });

  it('shows drafts and cancelled quotations too', async () => {
    const { deps, s } = await preparingShipment();
    const q = await createQuotation(deps, { subjectType: 'SHIPMENT', subjectId: s.id, pricing: { internationalShippingInr: 300_000 } }, ADMIN);
    expect((await getAdminQuotationDetail(deps, q.id)).status).toBe('DRAFT');
    await cancelQuotation(deps, q.id, ADMIN);
    const cancelled = await getAdminQuotationDetail(deps, q.id);
    expect(cancelled.status).toBe('CANCELLED');
    expect(cancelled.history.map((h) => h.action)).toContain('quotation.cancelled');
  });

  it('shows a sent quotation past its date as expired, as the customer sees it', async () => {
    const { deps, s, advance } = await preparingShipment();
    const q = await createQuotation(deps, { subjectType: 'SHIPMENT', subjectId: s.id, pricing: { internationalShippingInr: 300_000 } }, ADMIN);
    const sent = await sendQuotation(deps, q.id, ADMIN);
    expect(sent.validUntil).toBeDefined();
    advance(400);
    expect((await getAdminQuotationDetail(deps, q.id)).status).toBe('EXPIRED');
  });

  it('answers not found for an unknown quotation', async () => {
    const { deps } = await preparingShipment();
    await expect(getAdminQuotationDetail(deps, 'nope')).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('quotation PDF for staff', () => {
  const text = (f: { contentBase64: string }) => Buffer.from(f.contentBase64, 'base64').toString('latin1');

  it('downloads a sent quotation as the customer sees it', async () => {
    const { deps, s } = await preparingShipment();
    const q = await createQuotation(deps, { subjectType: 'SHIPMENT', subjectId: s.id, pricing: { internationalShippingInr: 300_000, applyShippingHandlingFee: true }, notesToCustomer: 'Packed in two boxes' }, ADMIN);
    await sendQuotation(deps, q.id, ADMIN);
    const file = await adminQuotationFile(deps, q.id);
    expect(file.filename).toBe(`RootsLocker-quotation-${q.quotationNumber}.pdf`);
    const pdf = text(file);
    expect(pdf.startsWith('%PDF-')).toBe(true);
    expect(pdf).toContain(q.quotationNumber);
    expect(pdf).toContain('Packed in two boxes');
    expect(pdf).toContain(`INR ${(q.totalBase / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`);
    // The handling fee is inside the shipping line, as on the customer's page.
    expect(q.lines.some((l) => l.code === 'HANDLING')).toBe(true);
    expect(pdf).not.toContain('Shipping handling fee');
  });

  it('leaves the duty estimate\'s staff notes out', async () => {
    const { deps, s } = await preparingShipment();
    const q = await createQuotation(deps, { subjectType: 'SHIPMENT', subjectId: s.id, pricing: { internationalShippingInr: 300_000 } }, ADMIN);
    const pdf = buildQuotationPdf({
      company: { legalName: 'RootsLocker', registeredAddress: '', supportEmail: 'help@example.com' },
      priceTolerancePct: 5,
      quotation: { ...q, dutyEstimate: { status: 'ESTIMATED', country: 'GB', currency: 'GBP', goodsValueInr: 100_000, lines: [{ kind: 'TAX', label: 'Import VAT', amountInr: 20_000, amountLocal: 2 }], totalInr: 20_000, totalLocal: 2, reasons: [], note: 'STAFFNOTE', sourceUrl: 'https://source.example' } },
    }).toString('latin1');
    expect(pdf).toContain('Import VAT');
    expect(pdf).not.toMatch(/STAFFNOTE|source\.example/);
  });

  it('is refused for a draft, and for a draft cancelled before it was sent', async () => {
    const { deps, s } = await preparingShipment();
    const q = await createQuotation(deps, { subjectType: 'SHIPMENT', subjectId: s.id, pricing: { internationalShippingInr: 300_000 } }, ADMIN);
    await expect(adminQuotationFile(deps, q.id)).rejects.toMatchObject({ code: 'QUOTATION_NOT_SENT' });
    await cancelQuotation(deps, q.id, ADMIN);
    await expect(adminQuotationFile(deps, q.id)).rejects.toMatchObject({ code: 'QUOTATION_NOT_SENT' });
    expect((await getAdminQuotationDetail(deps, q.id)).wasSent).toBe(false);
  });

  it('still downloads a sent quotation after it was cancelled, or expired, showing that status', async () => {
    const { deps, s, advance } = await preparingShipment();
    const q = await createQuotation(deps, { subjectType: 'SHIPMENT', subjectId: s.id, pricing: { internationalShippingInr: 300_000 } }, ADMIN);
    await sendQuotation(deps, q.id, ADMIN);
    advance(400);
    expect(text(await adminQuotationFile(deps, q.id))).toContain('(Expired)');
    await cancelQuotation(deps, q.id, ADMIN);
    expect(text(await adminQuotationFile(deps, q.id))).toContain('(Cancelled)');
    expect((await getAdminQuotationDetail(deps, q.id)).wasSent).toBe(true);
  });

  it('splits a long quotation over pages', async () => {
    const { deps, s } = await preparingShipment();
    const q = await createQuotation(deps, { subjectType: 'SHIPMENT', subjectId: s.id, pricing: { internationalShippingInr: 300_000 }, notesToCustomer: 'A long note for the customer. '.repeat(60) }, ADMIN);
    const lines = Array.from({ length: 40 }, (_, i) => ({ code: 'OTHER' as const, label: `Charge ${i}`, amount: 100 }));
    const pdf = buildQuotationPdf({ company: { legalName: 'RootsLocker', registeredAddress: '', supportEmail: 'help@example.com' }, priceTolerancePct: 5, quotation: { ...q, lines } }).toString('latin1');
    expect(pdf).toContain('/Count 2');
    expect(pdf).toContain('Charge 39');
  });
});
