import { describe, expect, it } from 'vitest';
import { createHarness } from './harness';

/**
 * Three parcels from three different sellers, each received with photos, weight and dimensions, are selected
 * together and shipped as ONE combined shipment, from the locker's "Ready to ship" list to delivery. At every
 * step the locker, each item page, the shipment page and the dashboard must agree.
 */
describe('combining three parcels into one shipment', () => {
  const h = createHarness();
  const customer = { sub: 'cs-customer' };
  const ops = { sub: 'cs-ops', groups: ['OPERATIONS'] };
  const finance = { sub: 'cs-finance', groups: ['FINANCE'] };
  const superAdmin = { sub: 'cs-super', groups: ['SUPER_ADMIN'] };
  const state: Record<string, any> = { items: [] as string[] };
  const PARCELS = [
    { name: 'Kanjivaram silk saree', seller: 'Nalli Silks', weight: 900, dims: { lengthCm: 30, widthCm: 20, heightCm: 10 } },
    { name: 'Brass pooja lamp', seller: 'Pothys', weight: 1200, dims: { lengthCm: 25, widthCm: 25, heightCm: 15 } },
    { name: 'Handloom cotton towels (set of 4)', seller: 'Fabindia', weight: 700, dims: { lengthCm: 28, widthCm: 22, heightCm: 12 } },
  ];

  async function everyoneAgrees(step: string) {
    const list = (await h.ok(customer, 'GET', '/me/locker/items')).items as any[];
    const shipment = state.shipmentId ? await h.ok(customer, 'GET', `/me/shipments/${state.shipmentId}`) : undefined;
    const dash = await h.ok(customer, 'GET', '/me/dashboard');
    for (const id of state.items) {
      const inList = list.find((i) => i.id === id);
      const page = await h.ok(customer, 'GET', `/me/locker/items/${id}`);
      expect(inList.display, `${step}: list vs item page`).toEqual(page.display);
      if (shipment) {
        expect(page.display.status, `${step}: item follows the shipment`).toBe(shipment.status);
        expect(page.display.shipment, step).toMatchObject({ id: shipment.id, status: shipment.status, itemCount: 3 });
      }
    }
    const ready = list.filter((i) => i.display.group === 'ready').length;
    expect(dash.locker.readyCount, `${step}: dashboard ready = Ready to ship`).toBe(ready);
    return { list, shipment, dash };
  }
  const patch = async (body: Record<string, unknown>) => {
    const s = await h.ok(ops, 'GET', `/admin/shipments/${state.shipmentId}`);
    return h.ok(ops, 'PATCH', `/admin/shipments/${state.shipmentId}`, { expectedVersion: s.version, ...body });
  };

  it('set-up: customer, address and three received parcels, each with photos, weight, dimensions and its own seller', async () => {
    const cfg = await h.ok(superAdmin, 'GET', '/admin/config');
    const carriers = cfg.carriers.map((c: any) => (c.code === 'DHL' ? { ...c, enabled: true, rateCard: [{ zone: 'ASIA', countries: ['JP'], baseInr: 150000, perKgInr: 80000, estimatedDays: { min: 3, max: 5 } }] } : c));
    await h.ok(superAdmin, 'PUT', '/admin/config', { expectedVersion: cfg.version, exchangeRates: { JPY: 0.56 }, carriers });
    const profile = await h.ok(customer, 'POST', '/auth/profile', { fullName: 'Combine Tester', country: 'JP', preferredCurrency: 'JPY' });
    state.lockerId = profile.lockerId;
    await h.ok(customer, 'POST', '/me/addresses', { type: 'BILLING', name: 'Billing Customer', line1: '4-5-6 Billing Street', city: 'Minato-ku', region: 'Tokyo', postalCode: '106-0032', country: 'JP', phone: '+81312345678' });
    state.addressId = (await h.ok(customer, 'POST', '/me/addresses', { type: 'SHIPPING', name: 'Combine Tester', line1: '1-2-3 Roppongi', city: 'Minato-ku', region: 'Tokyo', postalCode: '106-0032', country: 'JP', phone: '+81312345678', isDefault: true })).id;
    for (const p of PARCELS) {
      const up = await h.ok(ops, 'POST', `/admin/lockers/${state.lockerId}/photos/upload-url`, { kind: 'EXTERIOR', contentType: 'image/png', contentLength: 100 });
      const item = await h.ok(ops, 'POST', '/admin/locker-items', {
        lockerId: state.lockerId, productName: p.name, seller: p.seller, weightGrams: p.weight, dimensions: p.dims, condition: 'GOOD',
        photos: [{ photoId: up.photoId, kind: 'EXTERIOR', key: up.key }],
      });
      expect(item.photos).toHaveLength(1);
      state.items.push(item.id);
    }
    const list = (await h.ok(customer, 'GET', '/me/locker/items')).items as any[];
    expect(new Set(list.map((i) => i.seller)).size).toBe(3); // three different sellers
    expect(list.every((i) => i.weightGrams && i.dimensions)).toBe(true);
    const detail = await h.ok(customer, 'GET', `/me/locker/items/${state.items[0]}/photos`);
    expect(detail.items).toHaveLength(1);
  });

  it('1. all three are "Ready to ship" and the selection shows the combined weight', async () => {
    const { list, dash } = await everyoneAgrees('received');
    expect(list.filter((i) => i.display.group === 'ready')).toHaveLength(3);
    expect(dash.locker).toMatchObject({ readyCount: 3, totalWeightGrams: 2800 });
    const est = await h.ok(customer, 'POST', '/me/shipping-estimate', { itemIds: state.items, addressId: state.addressId });
    expect(est.totalWeightGrams).toBe(900 + 1200 + 700);
  });

  it('2. one request for all three creates a single shipment ("Shipping requested" wording is for one item only)', async () => {
    const res = await h.ok(customer, 'POST', '/me/consolidations', { itemIds: state.items, addressId: state.addressId, servicePreference: 'EXPRESS', acknowledgeWarnings: true });
    state.shipmentId = res.shipment.id;
    expect(res.shipment).toMatchObject({ status: 'CONSOLIDATION_REQUESTED', totalWeightGrams: 2800 });
    expect(res.shipment.itemIds.slice().sort()).toEqual([...state.items].sort());
    const { list, dash, shipment } = await everyoneAgrees('shipping requested');
    expect(list.filter((i) => i.display.group === 'ready')).toHaveLength(0);
    expect(dash.locker).toMatchObject({ readyCount: 0, inProgressCount: 3 });
    expect(dash.shipments).toMatchObject({ preparing: 1, beingPacked: 0 });
    expect(shipment.items).toHaveLength(3);
    const all = (await h.ok(customer, 'GET', '/me/shipments')).items as any[];
    expect(all).toHaveLength(1); // one combined shipment, not three
  });

  it('3. quoted → approved → paid: statuses and dashboard counts stay consistent', async () => {
    await patch({ status: 'PREPARING' });
    expect((await everyoneAgrees('preparing')).dash.shipments).toMatchObject({ preparing: 1 });
    const q = await h.ok(ops, 'POST', '/admin/quotations', { subjectType: 'SHIPMENT', subjectId: state.shipmentId, pricing: { internationalShippingInr: 480000, applyPackagingFee: true, applyHandlingFee: true }, carrierCode: 'DHL', serviceLevel: 'EXPRESS', estimatedDeliveryDays: { min: 3, max: 5 } });
    await h.ok(ops, 'POST', `/admin/quotations/${q.id}/send`, {});
    state.quotationId = q.id;
    let v = await everyoneAgrees('quotation pending');
    expect(v.shipment.status).toBe('QUOTATION_PENDING');
    expect(v.dash.shipments).toMatchObject({ quotationPending: 1, preparing: 0 });
    const cq = await h.ok(customer, 'GET', `/me/quotations/${q.id}`);
    expect(cq.displayCurrency).toBe('INR');
    const approved = await h.ok(customer, 'POST', `/me/quotations/${q.id}/approve`, { confirm: true, acceptTerms: true, expectedTotal: cq.totalDisplay, expectedCurrency: 'INR' });
    v = await everyoneAgrees('payment pending');
    expect(v.shipment.status).toBe('PAYMENT_PENDING');
    expect(v.dash.shipments).toMatchObject({ paymentPending: 1, quotationPending: 0 });
    await h.ok(finance, 'POST', `/admin/payments/${approved.payment.id}/record`, { status: 'PAID' });
    v = await everyoneAgrees('paid');
    expect(v.shipment.status).toBe('PAID');
    expect(v.dash.shipments).toMatchObject({ beingPacked: 1, preparing: 0, paymentPending: 0 });
    expect(v.shipment).toMatchObject({ carrierCode: 'DHL', serviceLevel: 'EXPRESS' });
  });

  it('4. packed → label → shipped → delivered: the three items move together to History', async () => {
    await patch({ status: 'PACKED', packedWeightGrams: 3300, packedDimensions: { lengthCm: 45, widthCm: 35, heightCm: 25 } });
    let v = await everyoneAgrees('packed');
    expect(v.dash.shipments).toMatchObject({ beingPacked: 1 });
    // Item weights add up to 2.80 kg; the packed weight (3.30 kg) includes packaging and is labelled as such on the page.
    expect(v.shipment.items.reduce((s: number, i: any) => s + i.weightGrams, 0)).toBe(2800);
    expect(v.shipment.packedWeightGrams).toBe(3300);
    await patch({ status: 'LABEL_CREATED', carrierCode: 'DHL', trackingNumber: '1234567890' });
    await everyoneAgrees('label created');
    for (const status of ['PICKED_UP', 'IN_TRANSIT', 'CUSTOMS', 'OUT_FOR_DELIVERY', 'DELIVERED']) {
      await patch({ status });
      v = await everyoneAgrees(status);
      expect(v.list.every((i) => i.display.group === 'history'), status).toBe(true);
    }
    expect(v.dash.shipments).toMatchObject({ delivered: 1, shipped: 0 });
    expect(v.dash.locker).toMatchObject({ readyCount: 0, inProgressCount: 0, historyCount: 3 });
  });

  it('customers never see internal staff notes on the shipment unless marked visible', async () => {
    const s = await h.ok(ops, 'GET', `/admin/shipments/${state.shipmentId}`);
    await h.ok(ops, 'POST', `/admin/shipments/${s.id}/tracking-events`, { description: 'internal: box dented, re-taped' });
    await h.ok(ops, 'POST', `/admin/shipments/${s.id}/tracking-events`, { description: 'Left Mumbai hub', customerVisible: true });
    const view = await h.ok(customer, 'GET', `/me/shipments/${s.id}`);
    const texts = view.events.map((e: any) => e.description);
    expect(texts).toContain('Left Mumbai hub');
    expect(texts).not.toContain('internal: box dented, re-taped');
  });
});
