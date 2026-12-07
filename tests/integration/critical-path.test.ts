import { describe, expect, it } from 'vitest';
import { createHarness } from './harness';

/**
 * The MVP's critical journey, end to end through the HTTP handlers:
 * register → profile/locker → address → shopping request → admin quotation → approve → pay →
 * purchase → receive → consolidate → shipping quotation → pay → pack → label → track → deliver.
 */
describe('critical path', () => {
  const h = createHarness();
  const customer = { sub: 'it-customer' };
  const agent = { sub: 'it-agent', groups: ['SHOPPING_AGENT'] };
  const ops = { sub: 'it-ops', groups: ['OPERATIONS'] };
  const finance = { sub: 'it-finance', groups: ['FINANCE'] };
  const superAdmin = { sub: 'it-super', groups: ['SUPER_ADMIN'] };
  const state: Record<string, any> = {};

  it('configures the platform (exchange rates, carrier rate card)', async () => {
    const cfg = await h.ok(superAdmin, 'GET', '/admin/config');
    const carriers = cfg.carriers.map((c: any) => (c.code === 'DHL' ? { ...c, enabled: true, rateCard: [{ zone: 'ASIA', countries: ['JP'], baseInr: 150000, perKgInr: 80000, estimatedDays: { min: 3, max: 5 } }] } : c));
    await h.ok(superAdmin, 'PUT', '/admin/config', { expectedVersion: cfg.version, exchangeRates: { JPY: 0.56 }, carriers });
  });

  it('registers the customer and allocates a locker', async () => {
    const me = await h.ok(customer, 'GET', '/me');
    expect(me.needsProfile).toBe(true);
    const profile = await h.ok(customer, 'POST', '/auth/profile', { fullName: 'Integration Customer', country: 'JP', preferredCurrency: 'JPY' });
    expect(profile.lockerId).toMatch(/^ROOTS-/);
    state.lockerId = profile.lockerId;
    const locker = await h.ok(customer, 'GET', '/me/locker');
    expect(locker.address.recipient).toContain(state.lockerId);
    expect(h.email.outbox.some((m) => m.subject.includes(state.lockerId))).toBe(true);
  });

  it('adds a default shipping address', async () => {
    await h.ok(customer, 'POST', '/me/addresses', { type: 'BILLING', name: 'Billing Customer', line1: '4-5-6 Billing Street', city: 'Minato-ku', region: 'Tokyo', postalCode: '106-0032', country: 'JP', phone: '+81312345678' });
    const a = await h.ok(customer, 'POST', '/me/addresses', { type: 'SHIPPING', name: 'Integration Customer', line1: '1-2-3 Roppongi', city: 'Minato-ku', region: 'Tokyo', postalCode: '106-0032', country: 'JP', phone: '+81 90 1111 2222' });
    expect(a.isDefault).toBe(true);
    state.addressId = a.id;
  });

  it('submits a personal shopping request', async () => {
    const sr = await h.ok(customer, 'POST', '/me/shopping-requests', {
      items: [{ productName: 'Handloom silk saree', productUrl: 'https://example.com/saree', quantity: 1, color: 'Mustard', maxBudget: { amount: 900000, currency: 'INR' } }],
      customerNotes: 'I want this saree from this website.',
    });
    expect(sr.status).toBe('SUBMITTED');
    state.srId = sr.id;
  });

  it('agent reviews and sends a quotation', async () => {
    const queue = await h.ok(agent, 'GET', '/admin/shopping-requests?status=SUBMITTED');
    expect(queue.items.map((r: any) => r.id)).toContain(state.srId);
    const detail = await h.ok(agent, 'GET', `/admin/shopping-requests/${state.srId}`);
    await h.ok(agent, 'PATCH', `/admin/shopping-requests/${state.srId}`, { expectedVersion: detail.version, status: 'REVIEWING' });
    const q = await h.ok(agent, 'POST', '/admin/quotations', {
      subjectType: 'SHOPPING_REQUEST',
      subjectId: state.srId,
      pricing: { productValueInr: 850000, applyServiceFee: true, domesticShippingInr: 10000, applyHandlingFee: true },
    });
    expect(q.status).toBe('DRAFT');
    await h.ok(agent, 'POST', `/admin/quotations/${q.id}/send`, {});
    state.q1 = q.id;
  });

  it('customer approves with explicit confirmation', async () => {
    const q = await h.ok(customer, 'GET', `/me/quotations/${state.q1}`);
    expect(q.displayCurrency).toBe('INR');
    const res = await h.ok(customer, 'POST', `/me/quotations/${state.q1}/approve`, { confirm: true, acceptTerms: true, expectedTotal: q.totalDisplay, expectedCurrency: 'INR' });
    expect(res.payment.status).toBe('PENDING');
    expect(res.order.transactionType).toBe('PERSONAL_SHOPPING');
    state.payment1 = res.payment.id;
  });

  it('finance records the payment; the agent purchases and records supplier details', async () => {
    const denied = await h.call(agent, 'POST', `/admin/payments/${state.payment1}/record`, { status: 'PAID' });
    expect(denied.status).toBe(403);
    await h.ok(finance, 'POST', `/admin/payments/${state.payment1}/record`, { status: 'PAID', providerReference: 'BANK-REF-1' });
    let sr = await h.ok(agent, 'GET', `/admin/shopping-requests/${state.srId}`);
    sr = await h.ok(agent, 'PATCH', `/admin/shopping-requests/${state.srId}`, { expectedVersion: sr.version, status: 'PURCHASE_IN_PROGRESS' });
    sr = await h.ok(agent, 'PATCH', `/admin/shopping-requests/${state.srId}`, {
      expectedVersion: sr.version,
      status: 'PURCHASED',
      purchases: [{ itemId: sr.items[0].id, supplier: 'Sample Silks', supplierOrderRef: 'SS-1001', unitPrice: { amount: 850000, currency: 'INR' } }],
    });
    expect(sr.items[0].purchases[0]).toMatchObject({ supplier: 'Sample Silks', amount: { amount: 850000 * sr.items[0].quantity } });
  });

  it('operations receives the package into the locker', async () => {
    const item = await h.ok(ops, 'POST', '/admin/locker-items', {
      noPhotosReason: 'test fixture',
      lockerId: state.lockerId,
      shoppingRequestId: state.srId,
      productName: 'Handloom silk saree',
      seller: 'Sample Silks',
      weightGrams: 950,
      dimensions: { lengthCm: 35, widthCm: 28, heightCm: 6 },
      condition: 'NOT_INSPECTED',
    });
    expect(item.status).toBe('INSPECTION_PENDING');
    await h.ok(ops, 'PATCH', `/admin/locker-items/${item.id}`, { expectedVersion: item.version, status: 'STORED', condition: 'GOOD', shippingEligibility: 'ALLOWED' });
    state.itemId = item.id;
    const sr = await h.ok(customer, 'GET', `/me/shopping-requests/${state.srId}`);
    expect(sr.status).toBe('RECEIVED');
    const items = await h.ok(customer, 'GET', '/me/locker/items');
    expect(items.items[0]).toMatchObject({ id: item.id, status: 'STORED' });
    expect(items.items[0]).not.toHaveProperty('notes');
  });

  it('customer requests consolidation and sees an estimate', async () => {
    const est = await h.ok(customer, 'POST', '/me/shipping-estimate', { itemIds: [state.itemId] });
    expect(est.shippingOptions[0].carrierCode).toBe('DHL');
    const res = await h.ok(customer, 'POST', '/me/consolidations', { itemIds: [state.itemId], addressId: state.addressId, acknowledgeWarnings: true });
    expect(res.shipment.status).toBe('CONSOLIDATION_REQUESTED');
    state.shipmentId = res.shipment.id;
  });

  it('operations quotes the shipment; customer approves; finance records payment', async () => {
    let s = await h.ok(ops, 'GET', `/admin/shipments/${state.shipmentId}`);
    s = await h.ok(ops, 'PATCH', `/admin/shipments/${state.shipmentId}`, { expectedVersion: s.version, status: 'PREPARING' });
    const q = await h.ok(ops, 'POST', '/admin/quotations', {
      subjectType: 'SHIPMENT',
      subjectId: state.shipmentId,
      pricing: { internationalShippingInr: 310000, applyPackagingFee: true, applyHandlingFee: true },
      carrierCode: 'DHL',
      serviceLevel: 'EXPRESS',
      estimatedDeliveryDays: { min: 3, max: 5 },
    });
    await h.ok(ops, 'POST', `/admin/quotations/${q.id}/send`, {});
    const cq = await h.ok(customer, 'GET', `/me/quotations/${q.id}`);
    const approved = await h.ok(customer, 'POST', `/me/quotations/${q.id}/approve`, { confirm: true, acceptTerms: true, expectedTotal: cq.totalDisplay, expectedCurrency: cq.displayCurrency });
    expect(approved.order.transactionType).toBe('INTERNATIONAL_SHIPPING');
    await h.ok(finance, 'POST', `/admin/payments/${approved.payment.id}/record`, { status: 'PAID' });
    const shipment = await h.ok(customer, 'GET', `/me/shipments/${state.shipmentId}`);
    expect(shipment.status).toBe('PAID');
  });

  it('operations packs, labels and ships; tracking reaches Delivered', async () => {
    let s = await h.ok(ops, 'GET', `/admin/shipments/${state.shipmentId}`);
    s = await h.ok(ops, 'PATCH', `/admin/shipments/${state.shipmentId}`, { expectedVersion: s.version, status: 'PACKED', packedWeightGrams: 1200, packedDimensions: { lengthCm: 36, widthCm: 29, heightCm: 8 } });
    s = await h.ok(ops, 'PATCH', `/admin/shipments/${state.shipmentId}`, { expectedVersion: s.version, status: 'LABEL_CREATED', trackingNumber: '1234567890' });
    for (const status of ['PICKED_UP', 'IN_TRANSIT', 'CUSTOMS', 'OUT_FOR_DELIVERY', 'DELIVERED']) {
      s = await h.ok(ops, 'PATCH', `/admin/shipments/${state.shipmentId}`, { expectedVersion: s.version, status, eventLocation: status === 'CUSTOMS' ? 'Narita' : undefined });
    }
    const view = await h.ok(customer, 'GET', `/me/shipments/${state.shipmentId}`);
    expect(view.status).toBe('DELIVERED');
    expect(view.timeline.every((m: any) => m.reachedAt)).toBe(true);
    expect(view.trackingUrl).toContain('1234567890');
    const notifications = await h.ok(customer, 'GET', '/me/notifications');
    const events = notifications.items.map((n: any) => n.event);
    expect(events).toEqual(expect.arrayContaining(['SHIPMENT_DELIVERED', 'SHIPMENT_DISPATCHED', 'CUSTOMS_UPDATE', 'PAYMENT_SUCCESSFUL', 'QUOTATION_READY', 'PACKAGE_RECEIVED']));
  });

  it('records a complete audit trail and dashboard metrics', async () => {
    const audit = await h.ok(superAdmin, 'GET', '/admin/audit?limit=100');
    const actions = new Set(audit.items.map((a: any) => a.action));
    for (const a of ['config.updated', 'quotation.sent', 'quotation.approved', 'payment.paid', 'package.received', 'shipment.updated']) expect(actions).toContain(a);
    expect(audit.items.find((a: any) => a.action === 'payment.paid').ipAddress).toBe('203.0.113.9');
    const dash = await h.ok(superAdmin, 'GET', '/admin/dashboard');
    expect(dash.metrics.paidOrders).toBe(2);
    expect(dash.metrics.shippingRevenueInr).toBe(310000);
  });
});
