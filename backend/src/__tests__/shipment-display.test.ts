import { describe, expect, it } from 'vitest';
import type { Order, Payment, Shipment } from '@rootslocker/shared';
import { publicTrackingUrl } from '../integrations/carriers';
import { getShipmentDetail, shipmentPrice } from '../services/shipments';
import { customer, testDeps } from './helpers';

const NOW = '2026-10-28T02:15:00.000Z';
const base = (userId: string, o: Partial<Shipment> = {}): Shipment => ({
  id: o.id ?? 'sh-1', shipmentNumber: `SH-${(o.id ?? 'sh-1').replace(/\W/g, '').toUpperCase()}`, userId, lockerId: 'ROOTS-1', status: 'DELIVERED', itemIds: [],
  destinationAddress: { name: 'A', line1: 'x', city: 'Tokyo', region: 'Tokyo', postalCode: '1', country: 'JP', phone: '1' },
  repackRequested: false, totalWeightGrams: 1000, restrictionWarnings: [], createdAt: NOW, updatedAt: NOW, version: 1, ...o,
});
const order = (userId: string, o: Partial<Order> = {}): Order => ({
  id: 'ord-1', orderNumber: 'O-1', userId, transactionType: 'INTERNATIONAL_SHIPPING', status: 'PAID', subjectType: 'SHIPMENT', subjectId: 'sh-1',
  amount: { amount: 1_234_500, currency: 'JPY' }, baseAmountInr: 700_000, exchangeRate: 0.56, createdAt: NOW, updatedAt: NOW, version: 1, ...o,
});
const payment = (userId: string, o: Partial<Payment> = {}): Payment => ({
  id: 'pay-1', paymentId: 'PAY-1', userId, orderId: 'ord-1', amount: { amount: 1_234_500, currency: 'JPY' }, status: 'PAID', provider: 'MANUAL',
  refundedAmount: 0, paidAt: '2026-10-20T08:00:00.000Z', createdAt: NOW, updatedAt: NOW, version: 1, ...o,
});

describe('shipment price shown to the customer', () => {
  it('shows what was paid, even when the shipment was never linked to its order (a delivered shipment used to show "—")', async () => {
    const { deps } = testDeps();
    await customer(deps, 'u1');
    // No `orderId` on the shipment and no estimate: found through the order that points at the shipment.
    const s = await deps.repos.shipments.create(base('u1'));
    await deps.repos.orders.create(order('u1'));
    await deps.repos.payments.create(payment('u1'));
    expect(await shipmentPrice(deps, s)).toEqual({ kind: 'PAID', amount: { amount: 1_234_500, currency: 'JPY' }, paidAt: '2026-10-20T08:00:00.000Z', reference: 'PAY-1' });
    expect((await getShipmentDetail(deps, s)).price?.kind).toBe('PAID');
  });

  it('falls back from paid to ordered, quoted, estimated, and to nothing', async () => {
    const { deps } = testDeps();
    await customer(deps, 'u1');
    const s = await deps.repos.shipments.create(base('u1', { status: 'PAYMENT_PENDING', orderId: 'ord-1', estimate: { amountInr: 500_000 } }));
    await deps.repos.orders.create(order('u1', { status: 'PENDING_PAYMENT' }));
    expect(await shipmentPrice(deps, s)).toMatchObject({ kind: 'ORDERED', amount: { amount: 1_234_500, currency: 'JPY' } });
    const noOrder = base('u1', { id: 'sh-2', orderId: undefined, estimate: { amountInr: 500_000 } });
    await deps.repos.shipments.create(noOrder);
    expect(await shipmentPrice(deps, noOrder)).toEqual({ kind: 'ESTIMATED', amount: { amount: 500_000, currency: 'INR' } });
    const bare = base('u1', { id: 'sh-3', orderId: undefined, estimate: undefined });
    await deps.repos.shipments.create(bare);
    expect(await shipmentPrice(deps, bare)).toBeUndefined();
  });

  it('a refunded or failed payment is not "paid"', async () => {
    const { deps } = testDeps();
    await customer(deps, 'u1');
    const s = await deps.repos.shipments.create(base('u1', { orderId: 'ord-1' }));
    await deps.repos.orders.create(order('u1'));
    await deps.repos.payments.create(payment('u1', { status: 'FAILED' }));
    expect((await shipmentPrice(deps, s))?.kind).toBe('ORDERED');
  });
});

describe('tracking links', () => {
  it('has a public tracking page for each carrier', () => {
    expect(publicTrackingUrl('DHL', 'ABC 123')).toBe('https://www.dhl.com/global-en/home/tracking/tracking-express.html?submit=1&tracking-id=ABC%20123');
    expect(publicTrackingUrl('FEDEX', '777')).toBe('https://www.fedex.com/fedextrack/?trknbr=777');
    expect(publicTrackingUrl('UPS', '1Z999')).toBe('https://www.ups.com/track?tracknum=1Z999');
    expect(publicTrackingUrl('INDIA_POST', 'EE123456789IN')).toContain('indiapost.gov.in');
    expect(publicTrackingUrl('SOMEONE_ELSE', '1')).toBeUndefined();
    expect(publicTrackingUrl(undefined, '1')).toBeUndefined();
    expect(publicTrackingUrl('DHL', undefined)).toBeUndefined();
  });

  it('links the tracking number even if the carrier has since been switched off', async () => {
    const { deps } = testDeps();
    await customer(deps, 'u1');
    const cfg = await deps.repos.config.get();
    await deps.repos.config.save({ ...cfg, carriers: cfg.carriers.map((c) => (c.code === 'DHL' ? { ...c, enabled: false } : c)), version: cfg.version + 1 }, cfg.version);
    const s = await deps.repos.shipments.create(base('u1', { carrierCode: 'DHL', trackingNumber: 'JD014600003RU' }));
    expect((await getShipmentDetail(deps, s)).trackingUrl).toContain('tracking-id=JD014600003RU');
  });
});
