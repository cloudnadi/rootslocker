import { describe, expect, it } from 'vitest';
import { createProduct } from '../services/catalog';
import { updateConfig } from '../services/config';
import { adminUpdateGift, cancelCustomerGift, createGiftOrder, getCustomerGift, previewGift } from '../services/gifts';
import { recordPayment } from '../services/payments';
import { approveQuotation, createQuotation, getCustomerQuotation, sendQuotation } from '../services/quotations';
import { ADMIN, customer, testDeps } from './helpers';

const actor = (id: string) => ({ type: 'CUSTOMER' as const, id });
const indiaRecipient = { name: 'Amma', phone: '+91 98470 00000', line1: '12 Temple Road', city: 'Kochi', region: 'Kerala', postalCode: '682001', country: 'IN' };
const ukRecipient = { name: 'Priya', phone: '+44 7700 900000', line1: '1 High St', city: 'London', postalCode: 'SW1A 1AA', country: 'GB' };

async function setup() {
  const t = testDeps();
  await updateConfig(t.deps, { expectedVersion: 0, exchangeRates: { AED: 22.9 } }, ADMIN);
  await customer(t.deps, 'u1', 'AE', 'AED');
  const hamper = await createProduct(t.deps, {
    slug: 'diwali-hamper', name: 'Diwali Hamper', kind: 'HAMPER', priceInr: 199900, stock: 2, status: 'PUBLISHED', weightGrams: 1200,
    hamperContents: [{ name: 'Kaju Katli', quantity: '100 g' }], restrictionFlags: ['FOOD'], shippingEligibility: 'ALLOWED', allowedCountries: ['GB'],
  }, ADMIN);
  return { ...t, hamper };
}

const base = (productId: string) => ({ productId, senderName: 'Rahul', giftMessage: 'Happy Diwali!', confirm: true as const });

describe('gift hampers — local delivery within India', () => {
  it('prices at checkout, locks currency, and moves to PAID on payment (reserving stock)', async () => {
    const { deps, hamper, email } = await setup();
    const preview = await previewGift(deps, { productId: hamper.id, quantity: 1, mode: 'LOCAL' });
    expect(preview.mode).toBe('LOCAL');
    const total = 'totalInr' in preview ? preview.totalInr : 0;
    expect(total).toBe(199900 + 15000);

    const res = await createGiftOrder(deps, 'u1', { ...base(hamper.id), mode: 'LOCAL', recipient: indiaRecipient, expectedTotalInr: total }, actor('u1'));
    if (!('giftOrder' in res)) throw new Error('expected order');
    expect(res.giftOrder.status).toBe('PENDING_PAYMENT');
    expect(res.order?.transactionType).toBe('GIFT_HAMPER');
    expect(res.order?.amount.currency).toBe('INR');
    expect(email.outbox.some((m) => m.subject.includes('Gift order'))).toBe(true);

    await recordPayment(deps, res.payment!.id, { status: 'PAID' }, ADMIN);
    const g = await getCustomerGift(deps, 'u1', res.giftOrder.id);
    expect(g.status).toBe('PAID');
    expect((await deps.repos.products.getOrThrow(hamper.id)).stock).toBe(1);
  });

  it('rejects non-Indian addresses, bad PIN codes, too-early dates and changed prices', async () => {
    const { deps, hamper } = await setup();
    await expect(createGiftOrder(deps, 'u1', { ...base(hamper.id), mode: 'LOCAL', recipient: ukRecipient }, actor('u1'))).rejects.toThrow(/India/);
    await expect(createGiftOrder(deps, 'u1', { ...base(hamper.id), mode: 'LOCAL', recipient: { ...indiaRecipient, postalCode: '123' } }, actor('u1'))).rejects.toThrow(/pin code/i);
    await expect(createGiftOrder(deps, 'u1', { ...base(hamper.id), mode: 'LOCAL', recipient: indiaRecipient, preferredDeliveryDate: '2026-09-01' }, actor('u1'))).rejects.toThrow(/earliest/);
    await expect(createGiftOrder(deps, 'u1', { ...base(hamper.id), mode: 'LOCAL', recipient: indiaRecipient, expectedTotalInr: 1 }, actor('u1'))).rejects.toMatchObject({ code: 'PRICE_CHANGED' });
    await expect(createGiftOrder(deps, 'u1', { ...base(hamper.id), mode: 'LOCAL', recipient: indiaRecipient, confirm: false }, actor('u1'))).rejects.toMatchObject({ statusCode: 400 });
  });

  it('only allows dispatch with carrier + tracking, and notifies on delivery', async () => {
    const { deps, hamper } = await setup();
    const res = await createGiftOrder(deps, 'u1', { ...base(hamper.id), mode: 'LOCAL', recipient: indiaRecipient }, actor('u1'));
    if (!('giftOrder' in res)) throw new Error('expected order');
    await recordPayment(deps, res.payment!.id, { status: 'PAID' }, ADMIN);
    // An unpaid gift can never be marked PAID by hand — only a recorded payment does that.
    const unpaid = await createGiftOrder(deps, 'u1', { ...base(hamper.id), mode: 'LOCAL', recipient: indiaRecipient }, actor('u1'));
    if (!('giftOrder' in unpaid)) throw new Error('expected order');
    await expect(adminUpdateGift(deps, unpaid.giftOrder.id, { expectedVersion: 1, status: 'PAID' }, ADMIN)).rejects.toThrow(/automatically/);
    let g = await deps.repos.giftOrders.getOrThrow(res.giftOrder.id);
    for (const status of ['PREPARING', 'PACKED'] as const) g = await adminUpdateGift(deps, g.id, { expectedVersion: g.version, status }, ADMIN);
    await expect(adminUpdateGift(deps, g.id, { expectedVersion: g.version, status: 'DISPATCHED' }, ADMIN)).rejects.toThrow(/tracking/);
    g = await adminUpdateGift(deps, g.id, { expectedVersion: g.version, status: 'DISPATCHED', carrierCode: 'BLUEDART', trackingNumber: 'BD123' }, ADMIN);
    g = await adminUpdateGift(deps, g.id, { expectedVersion: g.version, status: 'DELIVERED' }, ADMIN);
    expect(g.deliveredAt).toBeDefined();
    const notes = await deps.repos.notifications.listByOwner('u1');
    expect(notes.items.map((n) => n.event)).toEqual(expect.arrayContaining(['GIFT_DISPATCHED', 'GIFT_DELIVERED']));
  });

  it('customers can cancel before payment but not after, and cannot see others’ gifts', async () => {
    const { deps, hamper } = await setup();
    await customer(deps, 'u2', 'GB', 'GBP');
    const res = await createGiftOrder(deps, 'u1', { ...base(hamper.id), mode: 'LOCAL', recipient: indiaRecipient }, actor('u1'));
    if (!('giftOrder' in res)) throw new Error('expected order');
    await expect(getCustomerGift(deps, 'u2', res.giftOrder.id)).rejects.toMatchObject({ statusCode: 404 });
    const cancelled = await cancelCustomerGift(deps, 'u1', res.giftOrder.id, actor('u1'));
    expect(cancelled.status).toBe('CANCELLED');
    expect((await deps.repos.orders.getOrThrow(res.order!.id)).status).toBe('CANCELLED');
  });
});

describe('gift hampers — international', () => {
  it('requires acknowledgement of food warnings, then a quotation before payment', async () => {
    const { deps, hamper } = await setup();
    const needsAck = await createGiftOrder(deps, 'u1', { ...base(hamper.id), mode: 'INTERNATIONAL', recipient: ukRecipient }, actor('u1'));
    expect(needsAck).toMatchObject({ requiresAcknowledgement: true });
    const res = await createGiftOrder(deps, 'u1', { ...base(hamper.id), mode: 'INTERNATIONAL', recipient: ukRecipient, acknowledgeWarnings: true }, actor('u1'));
    if (!('giftOrder' in res)) throw new Error('expected order');
    expect(res.giftOrder.status).toBe('QUOTATION_PENDING');
    expect(res.payment).toBeUndefined(); // never charged before a quotation is approved

    const q = await createQuotation(deps, { subjectType: 'GIFT_ORDER', subjectId: res.giftOrder.id, pricing: { productValueInr: 199900, internationalShippingInr: 250000 } }, ADMIN);
    await sendQuotation(deps, q.id, ADMIN);
    expect((await deps.repos.giftOrders.getOrThrow(res.giftOrder.id)).status).toBe('QUOTATION_SENT');
    const cq = await getCustomerQuotation(deps, 'u1', q.id);
    const approved = await approveQuotation(deps, 'u1', q.id, { confirm: true, acceptTerms: true, expectedTotal: cq.totalDisplay, expectedCurrency: cq.displayCurrency }, actor('u1'));
    expect(approved.order.transactionType).toBe('GIFT_HAMPER');
    expect((await deps.repos.giftOrders.getOrThrow(res.giftOrder.id)).status).toBe('PENDING_PAYMENT');
    await recordPayment(deps, approved.payment.id, { status: 'PAID' }, ADMIN);
    expect((await deps.repos.giftOrders.getOrThrow(res.giftOrder.id)).status).toBe('PAID');
  });

  it('blocks destinations where the hamper is not verified, and India as an international address', async () => {
    const { deps, hamper } = await setup();
    const us = { ...ukRecipient, postalCode: '94105', country: 'US' };
    await expect(createGiftOrder(deps, 'u1', { ...base(hamper.id), mode: 'INTERNATIONAL', recipient: us, acknowledgeWarnings: true }, actor('u1'))).rejects.toThrow(/cannot be shipped/);
    await expect(createGiftOrder(deps, 'u1', { ...base(hamper.id), mode: 'INTERNATIONAL', recipient: indiaRecipient, acknowledgeWarnings: true }, actor('u1'))).rejects.toThrow(/within India/);
  });

  it('only quotes international gift orders', async () => {
    const { deps, hamper } = await setup();
    const res = await createGiftOrder(deps, 'u1', { ...base(hamper.id), mode: 'LOCAL', recipient: indiaRecipient }, actor('u1'));
    if (!('giftOrder' in res)) throw new Error('expected order');
    await expect(createQuotation(deps, { subjectType: 'GIFT_ORDER', subjectId: res.giftOrder.id, pricing: { productValueInr: 1 } }, ADMIN)).rejects.toThrow(/international/);
  });
});
