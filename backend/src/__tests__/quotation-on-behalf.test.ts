import { describe, expect, it } from 'vitest';
import { adminRouter } from '../api/admin-routes';
import { resolveAdminAuth } from '../auth/context';
import { createHttpHandler } from '../lib/http';
import { createOffer } from '../benefits';
import { updateConfig } from '../services/config';
import { approveQuotation, approveQuotationOnBehalf, createQuotation, previewApprovalOnBehalf, sendQuotation } from '../services/quotations';
import { recordPayment } from '../services/payments';
import { createAddress } from '../services/profile';
import { adminUpdateItem, receivePackage } from '../services/locker';
import { adminUpdateShipment, requestConsolidation, shipmentStatusBlockers } from '../services/shipments';
import { adminUpdateRequest, createShoppingRequest } from '../services/shopping';
import { ADMIN, customer, event, testDeps } from './helpers';

const actor = (id: string) => ({ type: 'CUSTOMER' as const, id });

/** A Personal Shopper quotation sent to the customer and not answered. */
async function sent(opts: { billing?: boolean } = {}) {
  const t = testDeps('2026-12-20T09:00:00.000Z');
  const { deps } = t;
  await updateConfig(deps, { expectedVersion: 0 }, ADMIN);
  await customer(deps, 'u1', 'JP', 'JPY', opts.billing ?? true);
  const sr = await createShoppingRequest(deps, 'u1', { items: [{ productName: 'Saree', quantity: 1 }] }, actor('u1'));
  await adminUpdateRequest(deps, sr.id, { expectedVersion: 1, status: 'REVIEWING' }, ADMIN);
  const draft = await createQuotation(deps, { subjectType: 'SHOPPING_REQUEST', subjectId: sr.id, pricing: { productValueInr: 200_000, applyServiceFee: true } }, ADMIN);
  const q = await sendQuotation(deps, draft.id, ADMIN);
  const api = createHttpHandler({ name: 'a', router: adminRouter(() => deps), resolveAuth: resolveAdminAuth });
  const post = async (path: string, body: unknown, group: string) => {
    const res = await api(event('POST', `/admin/quotations/${q.id}/${path}`, { claims: { sub: 'staff-1', email: 'staff@rootslocker.com', 'cognito:groups': [group] }, body }));
    return { status: res.statusCode, json: JSON.parse(res.body) };
  };
  const input = (over: Record<string, unknown> = {}) => ({ confirm: true, reason: 'Paid by UPI, confirmed on WhatsApp', expectedTotal: q.totalDisplay, expectedDiscountInr: 0, payment: 'RECEIVED', method: 'UPI', reference: '436512', ...over });
  return {
    ...t, sr, q,
    preview: (body: unknown = {}, group = 'SUPER_ADMIN') => post('approval-preview', body, group),
    approve: (over: Record<string, unknown> = {}, group = 'SUPER_ADMIN') => post('approve-on-behalf', input(over), group),
    orders: () => deps.repos.orders.listAllByOwner('u1'),
    events: async () => (await deps.repos.notifications.listAllByOwner('u1')).map((n) => n.event),
  };
}

const automaticOffer = { name: 'Fee offer', code: 'FEE100', automatic: true, benefit: { type: 'FIXED', amountInr: 10_000 } };

describe('approving a quotation for the customer', () => {
  it('approves it, records the direct payment, tells the customer and keeps who did it and why', async () => {
    const { deps, q, sr, approve, orders, events } = await sent();
    const { status, json } = await approve();
    expect(status).toBe(200);
    expect(json.payment).toMatchObject({ status: 'PAID', provider: 'MANUAL', providerReference: 'UPI 436512', amount: { amount: q.totalDisplay, currency: 'INR' } });

    expect(await deps.repos.quotations.getOrThrow(q.id)).toMatchObject({ status: 'APPROVED' });
    expect(await deps.repos.shoppingRequests.getOrThrow(sr.id)).toMatchObject({ status: 'APPROVED', orderId: json.order.id });
    expect(await orders()).toEqual([expect.objectContaining({ status: 'PAID', quotationId: q.id })]);
    expect(await events()).toEqual(expect.arrayContaining(['QUOTATION_APPROVED_BY_STAFF', 'PAYMENT_SUCCESSFUL']));
    const history = await deps.repos.audit.forEntity('QUOTATION', q.id);
    expect(history.map((a) => a.action)).not.toContain('quotation.approved');
    expect(history.find((a) => a.action === 'quotation.approved_on_behalf')).toMatchObject({
      actorType: 'ADMIN', actorId: 'staff-1', newValue: { status: 'APPROVED', reason: 'Paid by UPI, confirmed on WhatsApp', payment: 'RECEIVED', method: 'UPI', reference: '436512' },
    });
  });

  it('lets staff without the payment permission approve it, leaving the money for finance to record', async () => {
    const { deps, approve, orders, events } = await sent();
    expect((await approve({}, 'OPERATIONS')).status).toBe(403);
    expect(await orders()).toHaveLength(0);

    const { status, json } = await approve({ payment: 'BANK_TRANSFER', method: undefined, reference: undefined }, 'OPERATIONS');
    expect(status).toBe(200);
    expect(json.payment).toMatchObject({ status: 'PENDING', provider: 'MANUAL' });
    expect(await events()).not.toContain('PAYMENT_SUCCESSFUL');
    expect(await recordPayment(deps, json.payment.id, { status: 'PAID', providerReference: '436512' }, ADMIN)).toMatchObject({ status: 'PAID' });
    expect((await orders())[0]).toMatchObject({ status: 'PAID' });
  });

  it('is refused for staff without the permission', async () => {
    const { approve, preview, orders } = await sent();
    for (const group of ['FINANCE', 'SUPPORT', 'AUDITOR']) {
      expect((await preview({}, group)).status).toBe(403);
      expect((await approve({}, group)).status).toBe(403);
    }
    expect(await orders()).toHaveLength(0);
  });

  it('works after the valid-until date, when the customer paid in time and staff record it later', async () => {
    const { deps, q, approve, advance } = await sent();
    advance(60);
    await expect(approveQuotation(deps, 'u1', q.id, { confirm: true, acceptTerms: true, expectedTotal: q.totalDisplay, expectedCurrency: 'INR' }, actor('u1'))).rejects.toMatchObject({ statusCode: 400 });
    expect((await approve()).json.payment).toMatchObject({ status: 'PAID' });
  });

  it('shows an automatic offer first, and can leave it out when the customer paid the full price', async () => {
    const world = await sent();
    await createOffer(world.deps, automaticOffer, ADMIN);
    const withOffer = (await world.preview()).json;
    expect(withOffer.discountInr).toBe(10_000);
    expect(withOffer.payableInr).toBeLessThan(world.q.totalBase);
    // Not shown the discount: nothing is written.
    expect(await world.approve()).toMatchObject({ status: 409 });
    expect(await world.orders()).toHaveLength(0);

    expect((await world.preview({ applyOffers: false })).json).toMatchObject({ discountInr: 0, payableInr: world.q.totalBase });
    const { json } = await world.approve({ applyOffers: false });
    expect(json.payment).toMatchObject({ status: 'PAID', amount: { amount: world.q.totalDisplay } });
    expect(json.order.offer).toBeUndefined();
  });

  it('approves at the discounted amount the preview showed', async () => {
    const world = await sent();
    await createOffer(world.deps, automaticOffer, ADMIN);
    const { payableInr, discountInr } = (await world.preview()).json;
    expect((await world.approve({ expectedDiscountInr: discountInr })).json.payment).toMatchObject({ status: 'PAID', amount: { amount: payableInr } });
  });

  it('changes nothing when it cannot be approved', async () => {
    const noAddress = await sent({ billing: false });
    expect((await noAddress.preview()).json.hasBillingAddress).toBe(false);
    expect(await noAddress.approve()).toMatchObject({ status: 400 });

    const world = await sent();
    expect((await world.approve({ method: undefined })).status).toBe(400);
    expect((await world.approve({ reason: ' ' })).status).toBe(400);
    expect((await world.approve({ expectedTotal: 1 })).status).toBe(409);
    // The request was cancelled while its quotation was still open.
    const sr = await world.deps.repos.shoppingRequests.getOrThrow(world.sr.id);
    const cancelled = await world.deps.repos.shoppingRequests.save({ ...sr, status: 'CANCELLED' });
    expect((await world.approve()).status).toBe(400);
    await world.deps.repos.shoppingRequests.save({ ...cancelled, status: 'CUSTOMER_APPROVAL_REQUIRED' });
    expect(await world.orders()).toHaveLength(0);
    expect(await world.events()).not.toContain('QUOTATION_APPROVED_BY_STAFF');

    // Only once.
    expect((await world.approve()).status).toBe(200);
    expect((await world.approve()).status).toBe(400);
    expect(await world.orders()).toHaveLength(1);
  });
});

describe('approving after staff already moved the record on by hand', () => {
  const CARRIER = { code: 'DHL', name: 'DHL', enabled: true, volumetricDivisor: 5000, serviceLevels: [{ code: 'EXPRESS', name: 'Express' }], rateCard: [{ zone: 'JP', countries: ['JP'], baseInr: 100_000, perKgInr: 80_000, estimatedDays: { min: 3, max: 6 } }] };

  /** A shipment whose quotation was sent and never approved. */
  async function quotedShipment() {
    const { deps } = testDeps('2026-12-20T09:00:00.000Z');
    await updateConfig(deps, { expectedVersion: 0, carriers: [CARRIER, { ...CARRIER, code: 'UPS', name: 'UPS' }] }, ADMIN);
    const u = await customer(deps, 'u1');
    const addr = await createAddress(deps, 'u1', { type: 'SHIPPING', name: 'A', line1: 'x', city: 'Tokyo', postalCode: '106-0032', country: 'JP', phone: '+81 90 0000 0000' });
    const item = await receivePackage(deps, { lockerId: u.lockerId!, noPhotosReason: 'test fixture', productName: 'Saree', weightGrams: 900, condition: 'GOOD' }, ADMIN);
    await adminUpdateItem(deps, item.id, { expectedVersion: item.version, shippingEligibility: 'ALLOWED' }, ADMIN);
    const { shipment } = (await requestConsolidation(deps, 'u1', { itemIds: [item.id], addressId: addr.id, acknowledgeWarnings: true }, actor('u1'))) as { shipment: { id: string } };
    const load = () => deps.repos.shipments.getOrThrow(shipment.id);
    const move = async (...statuses: string[]) => { for (const status of statuses) await adminUpdateShipment(deps, shipment.id, { expectedVersion: (await load()).version, status }, ADMIN); };
    await move('PREPARING');
    // How shipments were left before statuses were checked against the quotation: moved on with nothing behind them.
    const setByHand = async (status: 'PAYMENT_PENDING' | 'PAID') => { await deps.repos.shipments.save({ ...(await load()), status }); };
    const draft = await createQuotation(deps, { subjectType: 'SHIPMENT', subjectId: shipment.id, pricing: { internationalShippingInr: 300_000 }, carrierCode: 'DHL' }, ADMIN);
    const q = await sendQuotation(deps, draft.id, ADMIN);
    const approve = () => approveQuotationOnBehalf(deps, q.id, { confirm: true, reason: 'Paid by UPI', expectedTotal: q.totalDisplay, expectedDiscountInr: 0, payment: 'RECEIVED', method: 'UPI' }, ADMIN, true);
    return { deps, q, load, move, setByHand, approve };
  }

  it('makes the order and payment for a shipment set to Paid by hand, and leaves the shipment Paid', async () => {
    const { deps, q, load, setByHand, approve } = await quotedShipment();
    await setByHand('PAID');
    expect(await deps.repos.orders.listAllByOwner('u1')).toHaveLength(0);
    expect(await previewApprovalOnBehalf(deps, q.id, {})).toMatchObject({ payableInr: q.totalBase });
    const { order, payment } = await approve();
    expect(payment).toMatchObject({ status: 'PAID', amount: { amount: q.totalDisplay } });
    expect(await load()).toMatchObject({ status: 'PAID', orderId: order.id });
    expect((await deps.repos.orders.getOrThrow(order.id)).status).toBe('PAID');
    expect((await deps.repos.quotations.getOrThrow(q.id)).status).toBe('APPROVED');
    await expect(approve()).rejects.toMatchObject({ statusCode: 400 });
  });

  it('keeps the carrier staff chose after the quotation, and the later status', async () => {
    const { deps, load, setByHand, approve } = await quotedShipment();
    await setByHand('PAID');
    await adminUpdateShipment(deps, (await load()).id, { expectedVersion: (await load()).version, carrierCode: 'UPS', packedWeightGrams: 900, packedDimensions: { lengthCm: 20, widthCm: 20, heightCm: 10 }, status: 'PACKED' }, ADMIN);
    const { order } = await approve();
    expect(await load()).toMatchObject({ status: 'PACKED', carrierCode: 'UPS', orderId: order.id });
  });

  it('moves a shipment set to payment pending by hand to Paid', async () => {
    const { load, setByHand, approve } = await quotedShipment();
    await setByHand('PAYMENT_PENDING');
    await approve();
    expect((await load()).status).toBe('PAID');
  });

  it('refuses a cancelled shipment, and one that already has a live order', async () => {
    const cancelled = await quotedShipment();
    await cancelled.move('CANCELLED');
    await expect(cancelled.approve()).rejects.toMatchObject({ statusCode: 400 });

    const billed = await quotedShipment();
    await billed.deps.repos.orders.create({ id: 'o1', orderNumber: 'ORD-OTHER1', userId: 'u1', status: 'PAID', subjectType: 'SHIPMENT', subjectId: (await billed.load()).id, createdAt: billed.q.createdAt, updatedAt: billed.q.createdAt, version: 1 } as never);
    await expect(billed.approve()).rejects.toThrow('ORD-OTHER1');
    expect((await billed.deps.repos.quotations.getOrThrow(billed.q.id)).status).toBe('SENT');
  });

  it('gives a shopping request set to Approved by hand its order, so purchasing can start', async () => {
    const { deps, sr, approve } = await sent();
    const r = await deps.repos.shoppingRequests.getOrThrow(sr.id);
    await adminUpdateRequest(deps, sr.id, { expectedVersion: r.version, status: 'APPROVED' }, ADMIN);
    const { status, json } = await approve();
    expect(status).toBe(200);
    const moved = await deps.repos.shoppingRequests.getOrThrow(sr.id);
    expect(moved).toMatchObject({ status: 'APPROVED', orderId: json.order.id });
    expect(await adminUpdateRequest(deps, sr.id, { expectedVersion: moved.version, status: 'PURCHASE_IN_PROGRESS' }, ADMIN)).toMatchObject({ status: 'PURCHASE_IN_PROGRESS' });
  });

  it('refuses to set a shipment to payment pending or paid by hand until its quotation is approved and paid', async () => {
    const { deps, q, load, move } = await quotedShipment();
    await expect(move('PAYMENT_PENDING')).rejects.toThrow(`Quotation ${q.quotationNumber} is not approved yet`);
    expect((await load()).status).toBe('QUOTATION_PENDING');
    expect(Object.keys(await shipmentStatusBlockers(deps, await load()))).toEqual(['PAYMENT_PENDING']);

    const { payment } = await approveQuotationOnBehalf(deps, q.id, { confirm: true, reason: 'Agreed by phone', expectedTotal: q.totalDisplay, expectedDiscountInr: 0, payment: 'BANK_TRANSFER' }, ADMIN, false);
    await expect(move('PAID')).rejects.toThrow('is not recorded yet');
    await expect(move('QUOTATION_PENDING')).rejects.toThrow('already approved');
    expect((await load()).status).toBe('PAYMENT_PENDING');

    await recordPayment(deps, payment.id, { status: 'PAID' }, ADMIN);
    expect((await load()).status).toBe('PAID');
    expect(await shipmentStatusBlockers(deps, await load())).toEqual({});
  });

  it('refuses "quotation pending" by hand when no quotation was sent, and still lets staff go back or cancel', async () => {
    const { deps, q, load, move } = await quotedShipment();
    await move('PREPARING');
    await deps.repos.quotations.save({ ...(await deps.repos.quotations.getOrThrow(q.id)), status: 'CANCELLED' });
    await expect(move('QUOTATION_PENDING')).rejects.toThrow('Send the customer a quotation first');
    await move('CANCELLED');
    expect((await load()).status).toBe('CANCELLED');
  });
});
