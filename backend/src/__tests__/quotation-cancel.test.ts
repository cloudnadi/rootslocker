import { describe, expect, it } from 'vitest';
import { adminRouter } from '../api/admin-routes';
import { resolveAdminAuth } from '../auth/context';
import { createHttpHandler } from '../lib/http';
import { updateConfig } from '../services/config';
import { cancelQuotation, createQuotation, listCustomerQuotations, sendQuotation } from '../services/quotations';
import { createAddress } from '../services/profile';
import { adminUpdateItem, receivePackage } from '../services/locker';
import { adminUpdateShipment, getShipmentDetail, requestConsolidation } from '../services/shipments';
import { ADMIN, customer, event, testDeps } from './helpers';

const actor = (id: string) => ({ type: 'CUSTOMER' as const, id });

const CARRIER = { code: 'DHL', name: 'DHL', enabled: true, volumetricDivisor: 5000, serviceLevels: [{ code: 'EXPRESS', name: 'Express' }], rateCard: [{ zone: 'JP', countries: ['JP'], baseInr: 100_000, perKgInr: 80_000, estimatedDays: { min: 3, max: 6 } }] };

async function preparingShipment() {
  const { deps } = testDeps('2026-11-26T09:00:00.000Z');
  await updateConfig(deps, { expectedVersion: 0, carriers: [CARRIER] }, ADMIN);
  await customer(deps, 'u1', 'JP', 'JPY');
  const addr = await createAddress(deps, 'u1', { type: 'SHIPPING', name: 'A', line1: 'x', city: 'Tokyo', postalCode: '106-0032', country: 'JP', phone: '+81 90 0000 0000' });
  const u = await deps.repos.users.getOrThrow('u1');
  const item = await receivePackage(deps, { lockerId: u.lockerId!, noPhotosReason: 'test fixture', productName: 'Saree', weightGrams: 900, condition: 'GOOD' }, ADMIN);
  await adminUpdateItem(deps, item.id, { expectedVersion: item.version, shippingEligibility: 'ALLOWED' }, ADMIN);
  const { shipment } = (await requestConsolidation(deps, 'u1', { itemIds: [item.id], addressId: addr.id, acknowledgeWarnings: true }, actor('u1'))) as { shipment: { id: string } };
  let s = await deps.repos.shipments.getOrThrow(shipment.id);
  s = await adminUpdateShipment(deps, s.id, { expectedVersion: s.version, status: 'PREPARING' }, ADMIN);
  return { deps, s };
}

describe('cancelling a sent shipping quotation', () => {
  it('puts the shipment back to preparing so a new quotation can be made', async () => {
    const { deps, s } = await preparingShipment();
    const q = await createQuotation(deps, { subjectType: 'SHIPMENT', subjectId: s.id, pricing: { internationalShippingInr: 300_000 } }, ADMIN);
    await sendQuotation(deps, q.id, ADMIN);
    const pending = await deps.repos.shipments.getOrThrow(s.id);
    expect(pending).toMatchObject({ status: 'QUOTATION_PENDING', activeQuotationId: q.id });

    await cancelQuotation(deps, q.id, ADMIN);
    const back = await deps.repos.shipments.getOrThrow(s.id);
    expect(back.status).toBe('PREPARING');
    expect(back.activeQuotationId).toBeUndefined();
    expect((await deps.repos.quotations.getOrThrow(q.id)).status).toBe('CANCELLED');
  });

  it('leaves the shipment alone when a draft is cancelled', async () => {
    const { deps, s } = await preparingShipment();
    const q = await createQuotation(deps, { subjectType: 'SHIPMENT', subjectId: s.id, pricing: { internationalShippingInr: 300_000 } }, ADMIN);
    await cancelQuotation(deps, q.id, ADMIN);
    expect((await deps.repos.shipments.getOrThrow(s.id)).status).toBe('PREPARING');
  });
});

describe('the suggested shipping charge after packing', () => {
  it('follows the packed weight, not the weight when the shipment was requested', async () => {
    const { deps, s } = await preparingShipment();
    const before = s.estimate?.amountInr;
    expect(before).toBeGreaterThan(0);
    const packed = await adminUpdateShipment(deps, s.id, { expectedVersion: s.version, packedWeightGrams: 6_000 }, ADMIN);
    expect(packed.estimate?.amountInr).toBeGreaterThan(before!);
  });

  it('is also correct for a shipment packed before the estimate was kept in step (stale stored estimate)', async () => {
    const { deps, s } = await preparingShipment();
    const stale = s.estimate!.amountInr;
    const packed = await deps.repos.shipments.save({ ...s, packedWeightGrams: 6_000, packedDimensions: { lengthCm: 30, widthCm: 30, heightCm: 30 } }); // no estimate refresh, as old data
    expect(packed.estimate!.amountInr).toBe(stale);
    const detail = await getShipmentDetail(deps, packed);
    expect(detail.estimate!.amountInr).toBeGreaterThan(stale);
  });
});

describe('deleting a cancelled quotation', () => {
  const as = (group: string) => ({ sub: 'staff-1', email: 'staff@rootslocker.com', 'cognito:groups': [group] });

  async function sentQuotation() {
    const { deps, s } = await preparingShipment();
    const q = await createQuotation(deps, { subjectType: 'SHIPMENT', subjectId: s.id, pricing: { internationalShippingInr: 300_000 } }, ADMIN);
    await sendQuotation(deps, q.id, ADMIN);
    const api = createHttpHandler({ name: 'a', router: adminRouter(() => deps), resolveAuth: resolveAdminAuth });
    const preview = (group = 'SUPER_ADMIN') => api(event('GET', `/admin/quotations/${q.id}/deletion-preview`, { claims: as(group) }));
    const remove = (confirm = q.quotationNumber, group = 'SUPER_ADMIN') => api(event('POST', `/admin/quotations/${q.id}/delete`, { claims: as(group), body: { reason: 'cancelled, not needed', confirm } }));
    return { deps, s, q, preview, remove };
  }

  it('removes it and its notifications, keeps the full record in the audit log and leaves the shipment as it is', async () => {
    const { deps, s, q, preview, remove } = await sentQuotation();
    const linked = async () => (await deps.repos.notifications.listAllByOwner('u1')).filter((n) => n.link?.includes(q.id));
    await cancelQuotation(deps, q.id, ADMIN);
    const linkedBefore = (await linked()).length;
    const otherBefore = (await deps.repos.notifications.listAllByOwner('u1')).length - linkedBefore;
    expect(linkedBefore).toBeGreaterThan(0);
    const shown = JSON.parse((await preview()).body);
    expect(shown.blockers).toEqual([]);
    expect(shown.notificationIds).toHaveLength(linkedBefore);

    const res = await remove(q.quotationNumber.toLowerCase());
    expect(res.statusCode).toBe(200);
    expect(await deps.repos.quotations.get(q.id)).toBeUndefined();
    expect(await listCustomerQuotations(deps, 'u1')).toEqual([]);
    expect(await linked()).toHaveLength(0);
    expect(await deps.repos.notifications.listAllByOwner('u1')).toHaveLength(otherBefore);
    expect((await deps.repos.shipments.getOrThrow(s.id)).status).toBe('PREPARING');
    const entry = (await deps.repos.audit.forEntity('QUOTATION', q.id)).find((a) => a.action === 'quotation.deleted');
    expect(entry).toMatchObject({ actorId: 'staff-1', previousValue: { quotationNumber: q.quotationNumber, status: 'CANCELLED', lines: q.lines }, newValue: { reason: 'cancelled, not needed' } });
  });

  it('refuses a quotation that is not cancelled, a wrong number, and staff who are not Super Admin', async () => {
    const { deps, q, preview, remove } = await sentQuotation();
    expect(JSON.parse((await preview()).body).blockers[0]).toContain('SENT');
    expect((await remove()).statusCode).toBe(400);
    await cancelQuotation(deps, q.id, ADMIN);
    expect((await remove('Q-WRONG1')).statusCode).toBe(400);
    expect((await preview('OPERATIONS')).statusCode).toBe(403);
    expect((await remove(q.quotationNumber, 'OPERATIONS')).statusCode).toBe(403);
    expect(await deps.repos.quotations.get(q.id)).toBeTruthy();
  });

  it('refuses one that an order was made from, even a cancelled order', async () => {
    const { deps, q, remove } = await sentQuotation();
    await cancelQuotation(deps, q.id, ADMIN);
    await deps.repos.orders.create({ id: 'o1', orderNumber: 'OR-1', userId: 'u1', status: 'CANCELLED', quotationId: q.id, createdAt: q.createdAt, updatedAt: q.createdAt, version: 1 } as never);
    const res = await remove();
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain('OR-1');
    expect(await deps.repos.quotations.get(q.id)).toBeTruthy();
  });
});
