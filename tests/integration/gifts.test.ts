import { beforeAll, describe, expect, it } from 'vitest';
import { createHarness } from './harness';

describe('gift hampers over HTTP', () => {
  const h = createHarness();
  const buyer = { sub: 'gift-buyer' };
  const other = { sub: 'gift-other' };
  const content = { sub: 'content', groups: ['CONTENT_MANAGER'] };
  const ops = { sub: 'ops', groups: ['OPERATIONS'] };
  const finance = { sub: 'finance', groups: ['FINANCE'] };
  const recipientIN = { name: 'Amma', phone: '+91 98470 00000', line1: '12 Temple Road', city: 'Kochi', region: 'Kerala', postalCode: '682001', country: 'IN' };
  let hamperId = '';

  beforeAll(async () => {
    await h.ok(buyer, 'POST', '/auth/profile', { fullName: 'Gift Buyer', country: 'AE', preferredCurrency: 'AED' });
    await h.ok(other, 'POST', '/auth/profile', { fullName: 'Other', country: 'GB', preferredCurrency: 'GBP' });
    const p = await h.ok(content, 'POST', '/admin/products', {
      slug: 'it-diwali-hamper', name: 'Diwali Hamper', kind: 'HAMPER', priceInr: 199900, stock: 5, status: 'PUBLISHED', weightGrams: 1200,
      hamperContents: [{ name: 'Kaju Katli', quantity: '100 g' }, { name: 'Diyas', quantity: '2' }], occasions: ['DIWALI'],
      restrictionFlags: ['FOOD'], shippingEligibility: 'ALLOWED', allowedCountries: ['GB'],
    });
    hamperId = p.id;
  });

  it('lists hampers publicly with their contents', async () => {
    const res = await h.ok(null, 'GET', '/public/products?kind=HAMPER');
    expect(res.items).toHaveLength(1);
    expect(res.items[0].hamperContents[0].name).toBe('Kaju Katli');
    const products = await h.ok(null, 'GET', '/public/products?kind=PRODUCT');
    expect(products.items).toHaveLength(0);
  });

  it('local gift: preview → order → payment → dispatch → delivered', async () => {
    const preview = await h.ok(null, 'POST', '/public/gift-quote', { productId: hamperId, quantity: 2, mode: 'LOCAL' });
    expect(preview.totalInr).toBe(2 * 199900 + 15000);
    // The invoice needs the customer's billing address, so paying is refused without one.
    const refused = await h.call(buyer, 'POST', '/me/gift-orders', { productId: hamperId, quantity: 2, mode: 'LOCAL', recipient: recipientIN, senderName: 'Rahul', confirm: true });
    expect(refused.status).toBe(400);
    await h.ok(buyer, 'POST', '/me/addresses', { type: 'BILLING', name: 'Rahul', line1: '4 Billing Road', city: 'London', postalCode: 'SW1A 1AA', country: 'GB', phone: '+44 7700 900000' });
    const created = await h.ok(buyer, 'POST', '/me/gift-orders', {
      productId: hamperId, quantity: 2, mode: 'LOCAL', recipient: recipientIN, senderName: 'Rahul', giftMessage: 'Happy Diwali Amma!',
      occasion: 'DIWALI', confirm: true, expectedTotalInr: preview.totalInr,
    });
    const giftId = created.giftOrder.id;
    expect(created.order.transactionType).toBe('GIFT_HAMPER');

    expect((await h.call(other, 'GET', `/me/gift-orders/${giftId}`)).status).toBe(404);
    expect((await h.call(buyer, 'GET', `/admin/gift-orders/${giftId}`)).status).toBe(403);

    await h.ok(finance, 'POST', `/admin/payments/${created.payment.id}/record`, { status: 'PAID' });
    let g = await h.ok(ops, 'GET', `/admin/gift-orders/${giftId}`);
    expect(g.status).toBe('PAID');
    expect(g.hamperContents).toHaveLength(2);
    for (const [status, extra] of [['PREPARING', {}], ['PACKED', {}], ['DISPATCHED', { carrierCode: 'BLUEDART', trackingNumber: 'BD1' }], ['DELIVERED', {}]] as const) {
      g = await h.ok(ops, 'PATCH', `/admin/gift-orders/${giftId}`, { expectedVersion: g.version, status, ...extra });
    }
    const view = await h.ok(buyer, 'GET', `/me/gift-orders/${giftId}`);
    expect(view.status).toBe('DELIVERED');
    const stock = await h.ok(content, 'GET', `/admin/products/${hamperId}`);
    expect(stock.stock).toBe(3);
  });

  it('international gift requires a quotation', async () => {
    const created = await h.ok(buyer, 'POST', '/me/gift-orders', {
      productId: hamperId, mode: 'INTERNATIONAL', senderName: 'Rahul', confirm: true, acknowledgeWarnings: true,
      recipient: { name: 'Priya', phone: '+44 7700 900000', line1: '1 High St', city: 'London', postalCode: 'SW1A 1AA', country: 'GB' },
    });
    expect(created.giftOrder.status).toBe('QUOTATION_PENDING');
    expect(created.payment).toBeUndefined();
    const q = await h.ok(ops, 'POST', '/admin/quotations', { subjectType: 'GIFT_ORDER', subjectId: created.giftOrder.id, pricing: { productValueInr: 199900, internationalShippingInr: 240000 }, displayCurrency: 'INR' });
    await h.ok(ops, 'POST', `/admin/quotations/${q.id}/send`, {});
    const g = await h.ok(buyer, 'GET', `/me/gift-orders/${created.giftOrder.id}`);
    expect(g.status).toBe('QUOTATION_SENT');
    expect(g.quotations[0].status).toBe('SENT');
  });
});
