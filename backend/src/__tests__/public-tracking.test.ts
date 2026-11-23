import { describe, expect, it } from 'vitest';
import { receivePackage, adminUpdateItem } from '../services/locker';
import { createAddress } from '../services/profile';
import { adminAddTrackingEvent, requestConsolidation } from '../services/shipments';
import { normalizePostcode, normalizeShipmentNumber, trackShipmentPublic } from '../services/public-tracking';
import { ADMIN, customer, event, testDeps } from './helpers';
import { publicRouter } from '../api/public-routes';
import { resolveAnonymous } from '../auth/context';
import { createHttpHandler } from '../lib/http';

const actor = (id: string) => ({ type: 'CUSTOMER' as const, id });

async function setup() {
  const t = testDeps();
  const u = await customer(t.deps, 'u1');
  const addr = await createAddress(t.deps, 'u1', { type: 'SHIPPING', name: 'Asha Menon', line1: '1-2-3 Roppongi', city: 'Tokyo', postalCode: '106-0032', country: 'JP', phone: '+81 90 0000 0000' });
  const i = await receivePackage(t.deps, { lockerId: u.lockerId, noPhotosReason: 'test fixture', productName: 'Saree', weightGrams: 800, condition: 'GOOD' }, ADMIN);
  await adminUpdateItem(t.deps, i.id, { expectedVersion: i.version, status: 'STORED', shippingEligibility: 'ALLOWED' }, ADMIN);
  const { shipment } = (await requestConsolidation(t.deps, 'u1', { itemIds: [i.id], addressId: addr.id, acknowledgeWarnings: true }, actor('u1'))) as { shipment: { id: string; shipmentNumber: string } };
  return { ...t, shipment };
}

describe('public shipment tracking', () => {
  it('finds a shipment by its number and destination postcode, with no personal data', async () => {
    const { deps, shipment } = await setup();
    const r = await trackShipmentPublic(deps, { shipmentNumber: shipment.shipmentNumber, postalCode: '106-0032' });
    expect(r.shipmentNumber).toBe(shipment.shipmentNumber);
    expect(r.status).toBe('CONSOLIDATION_REQUESTED');
    expect(r.destinationCountry).toBe('JP');
    expect(r.events.length).toBeGreaterThan(0);
    const json = JSON.stringify(r);
    for (const secret of ['Asha', 'Roppongi', '106-0032', 'Saree', '+81']) expect(json).not.toContain(secret);
  });

  it('accepts the number and postcode however they are typed', async () => {
    const { deps, shipment } = await setup();
    const loose = shipment.shipmentNumber.replace('-', ' ').toLowerCase();
    await expect(trackShipmentPublic(deps, { shipmentNumber: loose, postalCode: ' 1060032 ' })).resolves.toMatchObject({ shipmentNumber: shipment.shipmentNumber });
    expect(normalizePostcode('sw1a 1aa')).toBe(normalizePostcode('SW1A-1AA'));
    expect(normalizeShipmentNumber('shabc123')).toBe('SH-ABC123');
  });

  it('answers "not found" alike for a wrong postcode and an unknown number', async () => {
    const { deps, shipment } = await setup();
    await expect(trackShipmentPublic(deps, { shipmentNumber: shipment.shipmentNumber, postalCode: '100-0001' })).rejects.toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });
    await expect(trackShipmentPublic(deps, { shipmentNumber: 'SH-ZZZZZZ', postalCode: '106-0032' })).rejects.toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });
  });

  it('hides staff notes that were not marked for the customer', async () => {
    const { deps, shipment } = await setup();
    await adminAddTrackingEvent(deps, shipment.id, { description: 'Internal: check the invoice' }, ADMIN);
    const r = await trackShipmentPublic(deps, { shipmentNumber: shipment.shipmentNumber, postalCode: '106-0032' });
    expect(JSON.stringify(r)).not.toContain('Internal: check the invoice');
  });

  it('is served at POST /public/track', async () => {
    const { deps, shipment } = await setup();
    const api = createHttpHandler({ name: 'p', router: publicRouter(() => deps), resolveAuth: resolveAnonymous });
    const res = await api(event('POST', '/public/track', { body: { shipmentNumber: shipment.shipmentNumber, postalCode: '106-0032' } }));
    expect(res.statusCode).toBe(200);
  });
});
