import { describe, expect, it } from 'vitest';
import { updateConfig } from '../services/config';
import { cancelQuotation, createQuotation, sendQuotation } from '../services/quotations';
import { createAddress } from '../services/profile';
import { adminUpdateItem, receivePackage } from '../services/locker';
import { adminUpdateShipment, getShipmentDetail, requestConsolidation } from '../services/shipments';
import { ADMIN, customer, testDeps } from './helpers';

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
