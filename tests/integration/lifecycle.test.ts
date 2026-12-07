import { describe, expect, it } from 'vitest';
import { createHarness } from './harness';

/**
 * One locker item walked through its whole life: received → shipping requested → quoted → approved →
 * paid → packed → label → picked up → in transit → customs → out for delivery → delivered.
 * At every step the four places a customer looks (the locker list, the item page, the shipment page
 * and the dashboard) must tell the same story. This is the regression test for "shipment Paid, but the
 * item still says Consolidation requested — we are preparing your shipping quotation".
 */
describe('item lifecycle: locker, item page, shipment page and dashboard agree', () => {
  const h = createHarness();
  const customer = { sub: 'lc-customer' };
  const ops = { sub: 'lc-ops', groups: ['OPERATIONS'] };
  const finance = { sub: 'lc-finance', groups: ['FINANCE'] };
  const superAdmin = { sub: 'lc-super', groups: ['SUPER_ADMIN'] };
  const state: Record<string, any> = {};

  /** Reads all four views, asserts they agree, and returns them for step-specific checks. */
  async function views(step: string) {
    const list = (await h.ok(customer, 'GET', '/me/locker/items')).items as any[];
    const inList = list.find((i) => i.id === state.itemA);
    const page = await h.ok(customer, 'GET', `/me/locker/items/${state.itemA}`);
    const shipment = state.shipmentId ? await h.ok(customer, 'GET', `/me/shipments/${state.shipmentId}`) : undefined;
    const dash = await h.ok(customer, 'GET', '/me/dashboard');
    const locker = await h.ok(customer, 'GET', '/me/locker');

    // Locker list and item page: identical status, next step and group.
    expect(inList.display, `${step}: list vs item page`).toEqual(page.display);
    expect(inList.nextAction, `${step}: next step`).toEqual(page.nextAction);
    expect(page.nextAction, `${step}: next step comes from the display`).toEqual(page.display.nextAction);
    // With a shipment, both follow it: same status, same next step, never the stale stored item status.
    if (shipment) {
      expect(page.display.entity, step).toBe('shipment');
      expect(page.display.status, `${step}: item follows shipment status`).toBe(shipment.status);
      expect(page.display.shipment, step).toMatchObject({ id: shipment.id, shipmentNumber: shipment.shipmentNumber, status: shipment.status });
      expect(page.nextAction.key, `${step}: item next step = shipment next step`).toBe(shipment.nextAction.key);
    }
    // Dashboard counts come from the same grouping as the locker's lists.
    const count = (g: string) => list.filter((i) => i.display.group === g).length;
    expect(dash.locker.readyCount, `${step}: dashboard ready = locker "Ready to ship"`).toBe(count('ready'));
    expect(dash.locker.itemCount, step).toBe(count('ready'));
    expect(dash.locker.inProgressCount, `${step}: dashboard in progress`).toBe(list.filter((i) => i.display.group === 'progress' && i.status !== 'EXPECTED').length);
    expect(dash.locker.historyCount, `${step}: dashboard history`).toBe(count('history'));
    expect(locker.summary.readyCount).toBe(dash.locker.readyCount);
    return { inList, page, shipment, dash, list };
  }

  const patch = async (body: Record<string, unknown>) => {
    const s = await h.ok(ops, 'GET', `/admin/shipments/${state.shipmentId}`);
    return h.ok(ops, 'PATCH', `/admin/shipments/${state.shipmentId}`, { expectedVersion: s.version, ...body });
  };

  it('set-up: configuration, customer, address, and two items received into the locker', async () => {
    const cfg = await h.ok(superAdmin, 'GET', '/admin/config');
    const carriers = cfg.carriers.map((c: any) => (c.code === 'DHL' ? { ...c, enabled: true, rateCard: [{ zone: 'ASIA', countries: ['JP'], baseInr: 150000, perKgInr: 80000, estimatedDays: { min: 3, max: 5 } }] } : c));
    await h.ok(superAdmin, 'PUT', '/admin/config', { expectedVersion: cfg.version, exchangeRates: { JPY: 0.56 }, carriers });
    const profile = await h.ok(customer, 'POST', '/auth/profile', { fullName: 'Lifecycle Customer', country: 'JP', preferredCurrency: 'JPY' });
    state.lockerId = profile.lockerId;
    await h.ok(customer, 'POST', '/me/addresses', { type: 'BILLING', name: 'Billing Customer', line1: '4-5-6 Billing Street', city: 'Minato-ku', region: 'Tokyo', postalCode: '106-0032', country: 'JP', phone: '+81312345678' });
    const a = await h.ok(customer, 'POST', '/me/addresses', { type: 'SHIPPING', name: 'Lifecycle Customer', line1: '1-2-3 Roppongi', city: 'Minato-ku', region: 'Tokyo', postalCode: '106-0032', country: 'JP', phone: '+81312345678', isDefault: true });
    state.addressId = a.id;
    for (const [key, name] of [['itemA', 'Kanjivaram saree'], ['itemB', 'Brass lamp']] as const) {
      const item = await h.ok(ops, 'POST', '/admin/locker-items', { noPhotosReason: 'test fixture', lockerId: state.lockerId, productName: name, seller: 'Sample', weightGrams: 900, dimensions: { lengthCm: 30, widthCm: 20, heightCm: 10 }, condition: 'NOT_INSPECTED' });
      await h.ok(ops, 'PATCH', `/admin/locker-items/${item.id}`, { expectedVersion: item.version, status: 'STORED', condition: 'GOOD', shippingEligibility: 'ALLOWED' });
      state[key] = item.id;
    }
  });

  it('1. received: both items are ready to ship and the dashboard says 2', async () => {
    const v = await views('received');
    expect(v.list).toHaveLength(2);
    expect(v.inList.display).toMatchObject({ entity: 'lockerItem', status: 'STORED', group: 'ready' });
    expect(v.dash.locker).toMatchObject({ readyCount: 2, inProgressCount: 0, historyCount: 0 });
  });

  it('2. shipping requested for one item: it leaves "ready", the other stays', async () => {
    const res = await h.ok(customer, 'POST', '/me/consolidations', { itemIds: [state.itemA], addressId: state.addressId, servicePreference: 'EXPRESS', insuranceInterest: true, repack: true, acknowledgeWarnings: true });
    state.shipmentId = res.shipment.id;
    expect(res.shipment).toMatchObject({ status: 'CONSOLIDATION_REQUESTED', servicePreference: 'EXPRESS', insuranceInterest: true, repackRequested: true });
    const v = await views('consolidation requested');
    expect(v.page.display).toMatchObject({ entity: 'shipment', status: 'CONSOLIDATION_REQUESTED', group: 'progress' });
    expect(v.dash.locker).toMatchObject({ readyCount: 1, inProgressCount: 1, historyCount: 0 });
    expect(v.list.find((i) => i.id === state.itemB).display.group).toBe('ready');
    // The same item cannot be requested twice.
    const again = await h.call(customer, 'POST', '/me/consolidations', { itemIds: [state.itemA], addressId: state.addressId, acknowledgeWarnings: true });
    expect(again.status).toBe(400);
  });

  it('3. quoted: the shipment awaits the customer; the item says so', async () => {
    await patch({ status: 'PREPARING' });
    const q = await h.ok(ops, 'POST', '/admin/quotations', { subjectType: 'SHIPMENT', subjectId: state.shipmentId, pricing: { internationalShippingInr: 310000, applyPackagingFee: true, applyHandlingFee: true }, carrierCode: 'DHL', serviceLevel: 'EXPRESS', estimatedDeliveryDays: { min: 3, max: 5 } });
    await h.ok(ops, 'POST', `/admin/quotations/${q.id}/send`, {});
    state.quotationId = q.id;
    const v = await views('quoted');
    expect(v.shipment.status).toBe('QUOTATION_PENDING');
    expect(v.page.nextAction.customerMustAct).toBe(true);
    expect(v.shipment.price).toMatchObject({ kind: 'QUOTED' });
  });

  it('4. approved: awaiting payment', async () => {
    const cq = await h.ok(customer, 'GET', `/me/quotations/${state.quotationId}`);
    const approved = await h.ok(customer, 'POST', `/me/quotations/${state.quotationId}/approve`, { confirm: true, acceptTerms: true, expectedTotal: cq.totalDisplay, expectedCurrency: cq.displayCurrency });
    state.paymentId = approved.payment.id;
    state.total = cq.totalDisplay;
    state.currency = cq.displayCurrency;
    const v = await views('approved');
    expect(v.shipment.status).toBe('PAYMENT_PENDING');
    // What the customer accepted is copied onto the shipment.
    expect(v.shipment).toMatchObject({ carrierCode: 'DHL', serviceLevel: 'EXPRESS', estimatedDeliveryDays: { min: 3, max: 5 }, packedDimensions: { lengthCm: 30, widthCm: expect.any(Number), heightCm: expect.any(Number) } });
    expect(v.shipment.price).toMatchObject({ kind: 'ORDERED', amount: { amount: cq.totalDisplay, currency: cq.displayCurrency } });
  });

  it('5. paid: the item says Paid and shows the amount paid (never the stale "preparing your quotation")', async () => {
    await h.ok(finance, 'POST', `/admin/payments/${state.paymentId}/record`, { status: 'PAID' });
    const v = await views('paid');
    expect(v.shipment.status).toBe('PAID');
    expect(v.page.display).toMatchObject({ entity: 'shipment', status: 'PAID', group: 'progress' });
    expect(v.page.nextAction.key).toBe('next.shipment.PAID');
    expect(v.shipment).toMatchObject({ carrierCode: 'DHL', serviceLevel: 'EXPRESS', estimatedDeliveryDays: { min: 3, max: 5 } });
    expect(v.shipment.carrierName).toBeTruthy();
    // The stored item status is stale (admin never moved it), and that no longer matters.
    const stored = await h.ok(ops, 'GET', `/admin/locker-items/${state.itemA}`);
    expect(stored.status).toBe('CONSOLIDATION_REQUESTED');
    expect(v.shipment.price).toMatchObject({ kind: 'PAID', amount: { amount: state.total, currency: state.currency } });
    expect(v.shipment.price.paidAt).toBeTruthy();
    // The dashboard counts a paid shipment as "Paid", the word every other screen uses, not under "Preparing".
    expect(v.dash.shipments).toMatchObject({ beingPacked: 1, preparing: 0 });
  });

  it('6. packed, 7. label created: tracking is linked to the carrier\'s page', async () => {
    await patch({ status: 'PACKED', packedWeightGrams: 1200, packedDimensions: { lengthCm: 36, widthCm: 29, heightCm: 8 } });
    expect((await views('packed')).page.display).toMatchObject({ status: 'PACKED', group: 'progress' });
    await patch({ status: 'LABEL_CREATED', carrierCode: 'DHL', trackingNumber: '1234567890' });
    const v = await views('label created');
    expect(v.page.display).toMatchObject({ status: 'LABEL_CREATED', group: 'progress' });
    expect(v.shipment.trackingUrl).toBe('https://www.dhl.com/global-en/home/tracking/tracking-express.html?submit=1&tracking-id=1234567890');
  });

  it('8. shipped to 11. delivered: the item moves to History and stops counting as ready or in progress', async () => {
    for (const status of ['PICKED_UP', 'IN_TRANSIT', 'CUSTOMS', 'OUT_FOR_DELIVERY', 'DELIVERED']) {
      await patch({ status, eventLocation: status === 'CUSTOMS' ? 'Narita' : undefined });
      const v = await views(status);
      expect(v.page.display, status).toMatchObject({ entity: 'shipment', status, group: 'history' });
      expect(v.dash.locker, status).toMatchObject({ readyCount: 1, inProgressCount: 0, historyCount: 1 });
    }
    const v = await views('delivered');
    expect(v.page.nextAction.key).toBe('next.shipment.DELIVERED');
    // Still shows what was paid, once delivered.
    expect(v.shipment.price).toMatchObject({ kind: 'PAID', amount: { amount: state.total, currency: state.currency } });
    // The other item never moved.
    expect(v.list.find((i) => i.id === state.itemB).display).toMatchObject({ entity: 'lockerItem', status: 'STORED', group: 'ready' });
    // Storage totals count only what is waiting in the locker (item B), not the shipped item.
    const locker = await h.ok(customer, 'GET', '/me/locker');
    expect(locker.summary.totalWeightGrams).toBe(900);
  });
});
