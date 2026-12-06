import { describe, expect, it } from 'vitest';
import { SHIPMENT_STATUSES, canPrintShipmentLabel, type Shipment } from '@rootslocker/shared';
import { shipmentLabel } from '../services/shipments';
import { customer, testDeps } from './helpers';

const NOW = '2026-11-27T03:00:00.000Z';
const packed = (o: Partial<Shipment> = {}): Shipment => ({
  id: 'sh-1', shipmentNumber: 'SH-000123', userId: 'u1', lockerId: 'ROOTS-001001', status: 'PACKED', itemIds: [],
  destinationAddress: { name: 'Sreelakshmi Sreejith', line1: 'Minamikasai 4-8-16', city: 'Edogawa-ku', region: 'Tokyo', postalCode: '134-0085', country: 'JP', phone: '+81 90 0000 0000' },
  repackRequested: false, totalWeightGrams: 16_800, packedWeightGrams: 17_500, packedDimensions: { lengthCm: 60, widthCm: 40, heightCm: 40 },
  carrierCode: 'INDIA_POST', serviceLevel: 'EMS', restrictionWarnings: [], createdAt: NOW, updatedAt: NOW, version: 1, ...o,
});

describe('shipping label', () => {
  it('is printable from packed until the carrier picks the parcel up', () => {
    expect(SHIPMENT_STATUSES.filter(canPrintShipmentLabel)).toEqual(['PACKED', 'LABEL_CREATED', 'PICKED_UP']);
  });

  it('shows the hub as sender, the customer address, the packed weight and the print date', async () => {
    const { deps } = testDeps(NOW);
    await customer(deps, 'u1');
    const cfg = await deps.repos.config.get();
    await deps.repos.config.save({
      ...cfg,
      version: cfg.version + 1,
      warehouse: { ...cfg.warehouse, line1: 'Door No: 20/164, Kadalundi', city: 'Kozhikode', state: 'Kerala', pin: '673302', country: 'India', phone: '+91 98476 61029' },
    }, cfg.version);
    const label = await shipmentLabel(deps, packed());
    expect(label.from).toMatchObject({ name: 'ROOTSLOCKER GLOBAL PRIVATE LIMITED', line1: 'Door No: 20/164, Kadalundi', city: 'Kozhikode', region: 'Kerala', postalCode: '673302' });
    expect(label.fromConfigured).toBe(true);
    expect(label.to).toMatchObject({ name: 'Sreelakshmi Sreejith', postalCode: '134-0085', country: 'JP' });
    expect(label.weightGrams).toBe(17_500);
    expect(label.carrierName).toBe('India Post');
    expect(label.serviceLevelName).toBe('EMS Speed Post');
    expect(label.printedAt).toBe(NOW);
  });

  it('flags a hub address that is still the placeholder', async () => {
    const { deps } = testDeps(NOW);
    expect((await shipmentLabel(deps, packed())).fromConfigured).toBe(false);
  });

  it('refuses a shipment that is not packed yet, or already on its way', async () => {
    const { deps } = testDeps(NOW);
    await expect(shipmentLabel(deps, packed({ status: 'PAID' }))).rejects.toThrow(/once the shipment is packed/);
    await expect(shipmentLabel(deps, packed({ status: 'IN_TRANSIT' }))).rejects.toThrow(/once the shipment is packed/);
  });
});
