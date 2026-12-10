import { describe, expect, it } from 'vitest';
import { adminRouter } from '../api/admin-routes';
import { customerRouter } from '../api/customer-routes';
import { resolveAdminAuth, resolveCustomerAuth } from '../auth/context';
import { createOffer, updateOffer } from '../benefits';
import { createHttpHandler } from '../lib/http';
import { createProduct } from '../services/catalog';
import { checkoutPreview } from '../services/checkout-preview';
import { updateConfig } from '../services/config';
import { cancelCustomerGift, createGiftOrder } from '../services/gifts';
import { issueInvoiceForPayment } from '../services/invoices';
import { createStoreOrder, recordPayment } from '../services/payments';
import { approveQuotation, createQuotation, getCustomerQuotationDetail, sendQuotation } from '../services/quotations';
import { receiptLines } from '../services/receipts';
import { adminReopenQuotation } from '../services/payment-recovery';
import { adminUpdateRequest, createShoppingRequest } from '../services/shopping';
import type { Deps } from '../services/context';
import { ADMIN, customer, event, testDeps, addShippingAddress } from './helpers';

const actor = (id: string) => ({ type: 'CUSTOMER' as const, id });
const GST = { gstin: '32AAAAA0000A1ZB', stateCode: '32', invoicePrefix: 'RL', defaultRatePct: 18, rateByCode: {}, sacByCode: { DEFAULT: '998599' }, sacByKind: { GOODS: '50079090' }, exportZeroRated: true };
const WELCOME = { name: 'Welcome offer', code: 'WELCOMEHOME', automatic: true, benefit: { type: 'PERCENT', percent: 10, maxDiscountInr: 50_000 }, firstOrderOnly: true };

async function setup() {
  const t = testDeps('2026-12-01T09:00:00.000Z');
  await updateConfig(t.deps, { expectedVersion: 0, gst: GST }, ADMIN);
  for (const id of ['u1', 'u2']) { await customer(t.deps, id, 'JP', 'JPY'); await addShippingAddress(t.deps, id); }
  return t;
}

/** A sent personal-shopping quotation: ₹8,500 product + the personal-shopping fee (the eligible charge). */
async function sentQuotation(deps: Deps, userId = 'u1') {
  const sr = await createShoppingRequest(deps, userId, { items: [{ productName: 'Saree', quantity: 1 }] }, actor(userId));
  await adminUpdateRequest(deps, sr.id, { expectedVersion: 1, status: 'REVIEWING' }, ADMIN);
  const q = await createQuotation(deps, { subjectType: 'SHOPPING_REQUEST', subjectId: sr.id, pricing: { productValueInr: 850_000, applyServiceFee: true } }, ADMIN);
  await sendQuotation(deps, q.id, ADMIN);
  return deps.repos.quotations.getOrThrow(q.id);
}

const approve = (deps: Deps, userId: string, q: { id: string; totalDisplay: number }, extra: Record<string, unknown> = {}) =>
  approveQuotation(deps, userId, q.id, { confirm: true, acceptTerms: true, expectedTotal: q.totalDisplay, expectedCurrency: 'INR', ...extra }, actor(userId));

describe('offers at quotation approval', () => {
  it('applies the welcome offer automatically, takes it off the order and puts it on the invoice and receipt', async () => {
    const { deps } = await setup();
    await createOffer(deps, WELCOME, ADMIN);
    const q = await sentQuotation(deps);
    const fee = q.lines.find((l) => l.code === 'SERVICE_FEE')!.amount;
    const expected = Math.min(Math.round(fee / 10), 50_000);

    const preview = await checkoutPreview(deps, 'u1', { context: { type: 'QUOTATION', quotationId: q.id } });
    expect(preview).toMatchObject({ totalInr: q.totalBase, discountInr: expected, payableInr: q.totalBase - expected, applied: { code: 'WELCOMEHOME', label: 'Offer WELCOMEHOME', automatic: true } });

    const { order, payment } = await approve(deps, 'u1', q, { expectedDiscountInr: expected });
    expect(order.baseAmountInr).toBe(q.totalBase - expected);
    expect(payment.amount).toEqual({ amount: q.totalBase - expected, currency: 'INR' });
    expect(order.offer).toMatchObject({ code: 'WELCOMEHOME', discountInr: expected, status: 'RESERVED' });
    let offer = (await deps.repos.offers.findByCode('WELCOMEHOME'))!;
    expect(offer.usage).toEqual({ reserved: 1, redeemed: 0, reservedDiscountInr: expected, redeemedDiscountInr: 0 });

    await recordPayment(deps, payment.id, { status: 'PAID' }, ADMIN);
    offer = (await deps.repos.offers.findByCode('WELCOMEHOME'))!;
    expect(offer.usage).toEqual({ reserved: 0, redeemed: 1, reservedDiscountInr: 0, redeemedDiscountInr: expected });
    const paidOrder = await deps.repos.orders.getOrThrow(order.id);
    expect(paidOrder.offer?.status).toBe('REDEEMED');

    const invoice = await issueInvoiceForPayment(deps, await deps.repos.payments.getOrThrow(payment.id));
    // Deducted from the fee it applies to (the taxable value is net of it), never from the product cost.
    expect(invoice.lines.find((l) => l.kind === 'PERSONAL_SHOPPING_FEE')).toMatchObject({ taxableValue: fee - expected, discount: expected, discountLabel: 'Offer WELCOMEHOME' });
    expect(invoice.lines.find((l) => l.taxStatus === 'PURE_AGENT')?.discount).toBeUndefined();
    expect(invoice.totals.total).toBe(paidOrder.baseAmountInr); // the invoice adds up to what was paid
    expect(receiptLines(paidOrder, q).at(-1)).toEqual({ description: 'Offer WELCOMEHOME', amountInr: -expected, tax: false });
  });

  it('refuses a code that does not apply, or a discount that changed, and then writes nothing', async () => {
    const { deps } = await setup();
    const offer = await createOffer(deps, { name: 'Festival', code: 'ONAM500', benefit: { type: 'FIXED', amountInr: 50_000 } }, ADMIN);
    const q = await sentQuotation(deps);
    await expect(approve(deps, 'u1', q, { offerCode: 'NOPE1' })).rejects.toMatchObject({ statusCode: 400, code: 'OFFER_NOT_APPLICABLE' });
    await expect(approve(deps, 'u1', q, { offerCode: 'onam500', expectedDiscountInr: 1 })).rejects.toMatchObject({ statusCode: 409, code: 'OFFER_CHANGED' });
    expect((await deps.repos.quotations.getOrThrow(q.id)).status).toBe('SENT');
    expect(await deps.repos.orders.listAllByOwner('u1')).toHaveLength(0);
    expect((await deps.repos.offers.getOrThrow(offer.id)).usage.reserved).toBe(0);

    const preview = await checkoutPreview(deps, 'u1', { context: { type: 'QUOTATION', quotationId: q.id }, code: 'onam500' });
    expect(preview).toMatchObject({ discountInr: expect.any(Number), codeStatus: { code: 'ONAM500', ok: true, betterOfferApplied: false } });
    const { order } = await approve(deps, 'u1', q, { offerCode: ' onam500 ', expectedDiscountInr: preview.discountInr });
    expect(order.offer).toMatchObject({ code: 'ONAM500', automatic: false });
  });

  it('gives the larger discount when a code and an automatic offer both apply', async () => {
    const { deps } = await setup();
    await createOffer(deps, WELCOME, ADMIN);
    await createOffer(deps, { name: 'Tiny', code: 'TINY10', benefit: { type: 'FIXED', amountInr: 1_000 } }, ADMIN);
    const q = await sentQuotation(deps);
    const preview = await checkoutPreview(deps, 'u1', { context: { type: 'QUOTATION', quotationId: q.id }, code: 'TINY10' });
    expect(preview.applied?.code).toBe('WELCOMEHOME');
    expect(preview.codeStatus).toEqual({ code: 'TINY10', ok: true, betterOfferApplied: true });
  });

  it('keeps the per-customer limit and first-order rule', async () => {
    const { deps } = await setup();
    await createOffer(deps, { name: 'Once', code: 'ONCE1', benefit: { type: 'FIXED', amountInr: 10_000 } }, ADMIN);
    await approve(deps, 'u1', await sentQuotation(deps), { offerCode: 'ONCE1' });
    await expect(approve(deps, 'u1', await sentQuotation(deps), { offerCode: 'ONCE1' })).rejects.toMatchObject({ code: 'OFFER_NOT_APPLICABLE', details: { reason: 'CUSTOMER_LIMIT' } });

    await createOffer(deps, { ...WELCOME, code: 'FIRST1', automatic: false, perCustomerLimit: 5 }, ADMIN);
    const first = await approve(deps, 'u2', await sentQuotation(deps, 'u2'));
    await recordPayment(deps, first.payment.id, { status: 'PAID' }, ADMIN);
    await expect(approve(deps, 'u2', await sentQuotation(deps, 'u2'), { offerCode: 'FIRST1' })).rejects.toMatchObject({ details: { reason: 'FIRST_ORDER' } });
  });

  it('lets only one of two simultaneous checkouts take the last use', async () => {
    const { deps } = await setup();
    await createOffer(deps, { name: 'Last one', code: 'LAST1', benefit: { type: 'FIXED', amountInr: 10_000 }, totalLimit: 1 }, ADMIN);
    const [q1, q2] = [await sentQuotation(deps, 'u1'), await sentQuotation(deps, 'u2')];
    const results = await Promise.allSettled([approve(deps, 'u1', q1, { offerCode: 'LAST1' }), approve(deps, 'u2', q2, { offerCode: 'LAST1' })]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: { code: 'OFFER_NOT_APPLICABLE', details: { reason: 'TOTAL_LIMIT' } } });
    expect((await deps.repos.offers.findByCode('LAST1'))!.usage.reserved).toBe(1);
  });
});

describe('BUG-020: an approved quotation shows the discount and what is payable', () => {
  it('returns the offer line and the payable amount with the quotation, and the full total without an offer', async () => {
    const { deps } = await setup();
    await createOffer(deps, WELCOME, ADMIN);
    const q = await sentQuotation(deps);
    const fee = q.lines.find((l) => l.code === 'SERVICE_FEE')!.amount;
    const expected = Math.min(Math.round(fee / 10), 50_000);
    await approve(deps, 'u1', q, { expectedDiscountInr: expected });
    expect(await getCustomerQuotationDetail(deps, 'u1', q.id)).toMatchObject({
      totalBase: q.totalBase,
      payment: { payableInr: q.totalBase - expected, offer: { label: 'Offer WELCOMEHOME', discountInr: expected } },
    });

    const plain = (await setup()).deps; // no offers at all
    const q2 = await sentQuotation(plain, 'u2');
    await approve(plain, 'u2', q2);
    const d2 = (await getCustomerQuotationDetail(plain, 'u2', q2.id)) as { payment?: { payableInr: number; offer?: unknown } };
    expect(d2.payment?.payableInr).toBe(q2.totalBase);
    expect(d2.payment).not.toHaveProperty('offer');
  });
});

describe('offers on Shop and gift orders', () => {
  async function shop(deps: Deps) {
    const product = await createProduct(deps, { slug: 'kasavu-saree', name: 'Kasavu saree', priceInr: 300_000, stock: 5, status: 'PUBLISHED', restrictionFlags: [], shippingEligibility: 'ALLOWED', allowedCountries: ['JP'] }, ADMIN);
    const hamper = await createProduct(deps, { slug: 'onam-hamper', name: 'Onam hamper', kind: 'HAMPER', priceInr: 199_900, stock: 5, status: 'PUBLISHED', weightGrams: 1000, restrictionFlags: [], shippingEligibility: 'ALLOWED', allowedCountries: [] }, ADMIN);
    return { product, hamper };
  }

  it('does not apply a fees-only offer to Shop products', async () => {
    const { deps } = await setup();
    await createOffer(deps, { ...WELCOME, automatic: false }, ADMIN);
    const { product } = await shop(deps);
    const items = [{ productId: product.id, quantity: 1 }];
    const preview = await checkoutPreview(deps, 'u1', { context: { type: 'STORE_ORDER', items }, code: 'WELCOMEHOME' });
    expect(preview).toMatchObject({ discountInr: 0, codeStatus: { ok: false, reason: 'NOT_ELIGIBLE' } });
    await expect(createStoreOrder(deps, 'u1', { items, confirm: true, offerCode: 'WELCOMEHOME' }, actor('u1'))).rejects.toMatchObject({ code: 'OFFER_NOT_APPLICABLE' });
  });

  it('completes an order an offer makes free without the payment gateway', async () => {
    const { deps } = await setup();
    await createOffer(deps, { name: 'Free saree', code: 'FREESAREE', benefit: { type: 'PERCENT', percent: 100 }, eligibleLineCodes: ['PRODUCT'], orderTypes: ['STORE_ORDER'] }, ADMIN);
    const { product } = await shop(deps);
    const res = await createStoreOrder(deps, 'u1', { items: [{ productId: product.id, quantity: 1 }], confirm: true, offerCode: 'FREESAREE', expectedDiscountInr: 300_000 }, actor('u1'));
    if (!('payment' in res) || !res.payment || !res.order) throw new Error('expected an order');
    expect(res.payment).toMatchObject({ provider: 'BENEFITS', status: 'PAID', amount: { amount: 0, currency: 'INR' } });
    const order = await deps.repos.orders.getOrThrow(res.order.id);
    expect(order).toMatchObject({ status: 'PAID', baseAmountInr: 0, offer: { status: 'REDEEMED', discountInr: 300_000 } });
    const invoice = await issueInvoiceForPayment(deps, res.payment);
    expect(invoice.totals.total).toBe(0);
  });

  it('gives the offer use back when an unpaid gift order is cancelled', async () => {
    const { deps } = await setup();
    const offer = await createOffer(deps, { name: 'Gift delivery', code: 'FREEDELIVERY', benefit: { type: 'PERCENT', percent: 100 }, eligibleLineCodes: ['DOMESTIC_SHIPPING'], orderTypes: ['GIFT_HAMPER'] }, ADMIN);
    const { hamper } = await shop(deps);
    const recipient = { name: 'Amma', phone: '+91 98470 00000', line1: '12 Temple Road', city: 'Kochi', region: 'Kerala', postalCode: '682001', country: 'IN' };
    const res = await createGiftOrder(deps, 'u1', { productId: hamper.id, mode: 'LOCAL', recipient, senderName: 'Rahul', confirm: true, offerCode: 'FREEDELIVERY' }, actor('u1'));
    if (!('giftOrder' in res)) throw new Error('expected a gift order');
    expect(res.order?.offer?.discountInr).toBeGreaterThan(0);
    expect((await deps.repos.offers.getOrThrow(offer.id)).usage.reserved).toBe(1);

    await cancelCustomerGift(deps, 'u1', res.giftOrder.id, actor('u1'));
    expect((await deps.repos.offers.getOrThrow(offer.id)).usage).toMatchObject({ reserved: 0, reservedDiscountInr: 0 });
    expect((await deps.repos.orders.getOrThrow(res.order!.id)).offer?.status).toBe('RELEASED');
    expect(await deps.repos.offers.claimsFor(offer.id, 'u1')).toHaveLength(0); // the customer can use it again
  });
});

describe('offers and payment recovery', () => {
  it('gives the code back when staff reopen a quotation whose payment never went through', async () => {
    const { deps } = await setup();
    const offer = await createOffer(deps, { name: 'Once', code: 'ONCE1', benefit: { type: 'FIXED', amountInr: 10_000 } }, ADMIN);
    const q = await sentQuotation(deps);
    const first = await approve(deps, 'u1', q, { offerCode: 'ONCE1' });
    expect((await deps.repos.offers.getOrThrow(offer.id)).usage.reserved).toBe(1);

    await recordPayment(deps, first.payment.id, { status: 'FAILED', failureReason: 'Customer will not pay this one' }, ADMIN);
    await adminReopenQuotation(deps, first.order.id, { reason: 'Customer wants to start over' }, ADMIN);
    expect((await deps.repos.offers.getOrThrow(offer.id)).usage.reserved).toBe(0);
    expect((await deps.repos.orders.getOrThrow(first.order.id)).offer?.status).toBe('RELEASED');

    const again = await approve(deps, 'u1', await deps.repos.quotations.getOrThrow(q.id), { offerCode: 'ONCE1' });
    expect(again.order.offer).toMatchObject({ code: 'ONCE1', status: 'RESERVED' });
  });
});

describe('admin offers', () => {
  it('keeps codes unique, frees a code when it changes, and needs a code or automatic', async () => {
    const { deps } = await setup();
    const a = await createOffer(deps, { name: 'A', code: 'SPRING10', benefit: { type: 'PERCENT', percent: 10 } }, ADMIN);
    await expect(createOffer(deps, { name: 'B', code: 'spring10', benefit: { type: 'PERCENT', percent: 5 } }, ADMIN)).rejects.toMatchObject({ statusCode: 409 });
    await expect(createOffer(deps, { name: 'C', benefit: { type: 'PERCENT', percent: 5 } }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
    await expect(createOffer(deps, { name: 'D', code: 'X!', benefit: { type: 'PERCENT', percent: 5 } }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });

    const renamed = await updateOffer(deps, a.id, { name: 'A', code: 'SUMMER10', benefit: { type: 'PERCENT', percent: 10 }, endsAt: '2026-12-31', expectedVersion: a.version }, ADMIN);
    expect(renamed).toMatchObject({ code: 'SUMMER10', endsAt: '2026-12-31T18:29:59.999Z', usage: a.usage }); // end of the day in India
    expect(await deps.repos.offers.findByCode('SPRING10')).toBeUndefined();
    await createOffer(deps, { name: 'B', code: 'SPRING10', benefit: { type: 'PERCENT', percent: 5 } }, ADMIN);
    await expect(updateOffer(deps, a.id, { name: 'A', code: 'SUMMER10', benefit: { type: 'PERCENT', percent: 10 }, expectedVersion: a.version }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('is permission-checked: support can view offers, only offer managers can change them', async () => {
    const t = await setup();
    const adminApi = createHttpHandler({ name: 'a', router: adminRouter(() => t.deps), resolveAuth: resolveAdminAuth });
    const customerApi = createHttpHandler({ name: 'c', router: customerRouter(() => t.deps), resolveAuth: resolveCustomerAuth });
    const as = (sub: string, groups: string[] = []) => ({ sub, email: `${sub}@example.com`, 'cognito:groups': groups });
    const body = { name: 'Diwali', code: 'DIWALI500', benefit: { type: 'FIXED', amountInr: 50_000 } };
    expect((await adminApi(event('POST', '/admin/offers', { claims: as('s', ['SUPPORT']), body }))).statusCode).toBe(403);
    expect((await adminApi(event('POST', '/admin/offers', { claims: as('c', ['CONTENT_MANAGER']), body }))).statusCode).toBe(201);
    const list = await adminApi(event('GET', '/admin/offers', { claims: as('s', ['SUPPORT']) }));
    expect(JSON.parse(list.body).items).toHaveLength(1);

    const q = await sentQuotation(t.deps);
    const res = await customerApi(event('POST', '/me/checkout/preview', { claims: as('u1'), body: { context: { type: 'QUOTATION', quotationId: q.id }, code: 'diwali500' } }));
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ discountInr: expect.any(Number), applied: { code: 'DIWALI500' } });
    const other = await customerApi(event('POST', '/me/checkout/preview', { claims: as('u2'), body: { context: { type: 'QUOTATION', quotationId: q.id } } }));
    expect(other.statusCode).toBe(404); // another customer's quotation is not found
  });
});
