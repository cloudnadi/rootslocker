import { describe, expect, it } from 'vitest';
import { updateConfig } from '../services/config';
import { cancelQuotation, createQuotation, getAdminQuotationDetail, sendQuotation } from '../services/quotations';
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
