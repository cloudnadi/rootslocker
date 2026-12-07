import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createOffer, generatePersonalCodes, listPersonalCodes } from '../benefits';
import { ManualPaymentProvider, PaymentProviderRegistry } from '../integrations/payments';
import { RazorpayPaymentProvider, type RazorpayCredentials } from '../integrations/razorpay';
import { adminDashboard } from '../services/dashboard';
import { updateConfig } from '../services/config';
import { checkoutPreview } from '../services/checkout-preview';
import { cancelOwnUnpaidOrder, changeOrderOffer, releaseExpiredOfferHolds } from '../services/offer-holds';
import { createProduct } from '../services/catalog';
import { confirmRazorpayPayment, createRefund, createStoreOrder, recordPayment } from '../services/payments';
import { approveQuotation, createQuotation, getCustomerQuotationDetail, sendQuotation, type QuotationPaymentState } from '../services/quotations';
import { receiptLines } from '../services/receipts';
import { adminUpdateRequest, createShoppingRequest } from '../services/shopping';
import type { Deps } from '../services/context';
import { ADMIN, customer, testDeps, addShippingAddress } from './helpers';

const actor = (id: string) => ({ type: 'CUSTOMER' as const, id });
const HOUR = 1 / 24;
const CREDS: RazorpayCredentials = { keyId: 'rzp_test_abc123', keySecret: 'key_secret_test', webhookSecret: 'whsec_test' };
const sign = (payload: string) => createHmac('sha256', CREDS.keySecret).update(payload).digest('hex');
const WELCOME = { name: 'Welcome offer', code: 'WELCOMEHOME', automatic: true, benefit: { type: 'PERCENT', percent: 10, maxDiscountInr: 50_000 }, firstOrderOnly: true };

/** A fake Razorpay API: orders and refunds succeed. */
function razorpay() {
  let n = 0;
  const http = (async (url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    if (url.endsWith('/orders')) return new Response(JSON.stringify({ id: `order_TEST${++n}xyz`, amount: body.amount, currency: body.currency }), { status: 200 });
    if (url.includes('/refund')) return new Response(JSON.stringify({ id: 'rfnd_TEST1', status: 'processed' }), { status: 200 });
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;
  return new PaymentProviderRegistry([new RazorpayPaymentProvider(async () => CREDS, ['INR'], http), new ManualPaymentProvider()], 'RAZORPAY');
}

/** Customers in India (INR, so Razorpay is used) unless `online` is false (bank transfer). */
async function setup(online = true) {
  const t = testDeps('2026-12-01T09:00:00.000Z', online ? { payments: razorpay() } : {});
  for (const id of ['u1', 'u2']) { await customer(t.deps, id, 'IN', 'INR'); await addShippingAddress(t.deps, id, 'IN'); }
  return t;
}

/** A sent personal-shopping quotation: ₹8,500 product + the personal-shopping fee. */
async function sentQuotation(deps: Deps, userId = 'u1', validDays?: number) {
  const sr = await createShoppingRequest(deps, userId, { items: [{ productName: 'Saree', quantity: 1 }] }, actor(userId));
  await adminUpdateRequest(deps, sr.id, { expectedVersion: 1, status: 'REVIEWING' }, ADMIN);
  const q = await createQuotation(deps, { subjectType: 'SHOPPING_REQUEST', subjectId: sr.id, pricing: { productValueInr: 850_000, applyServiceFee: true }, ...(validDays ? { validDays } : {}) }, ADMIN);
  await sendQuotation(deps, q.id, ADMIN);
  return deps.repos.quotations.getOrThrow(q.id);
}

/** Where payment stands on the customer's quotation page. */
const paymentState = async (deps: Deps, userId: string, id: string) => ((await getCustomerQuotationDetail(deps, userId, id)) as { payment?: QuotationPaymentState }).payment;

const approve = (deps: Deps, userId: string, q: { id: string; totalDisplay: number }, extra: Record<string, unknown> = {}) =>
  approveQuotation(deps, userId, q.id, { confirm: true, acceptTerms: true, expectedTotal: q.totalDisplay, expectedCurrency: 'INR', ...extra }, actor(userId));

describe('discount holds on unpaid orders', () => {
  it('cancels an unpaid order 48 hours after approval, releases its offer and reopens the quotation', async () => {
    const { deps, advance } = await setup();
    await createOffer(deps, WELCOME, ADMIN);
    const q = await sentQuotation(deps);
    const { order, payment } = await approve(deps, 'u1', q);
    expect(payment).toMatchObject({ provider: 'RAZORPAY', status: 'PENDING' });
    expect(order.offer).toMatchObject({ status: 'RESERVED', holdUntil: '2026-12-03T09:00:00.000Z' });
    expect(await paymentState(deps, 'u1', q.id)).toMatchObject({ holdUntil: '2026-12-03T09:00:00.000Z', canChangeOffer: true });

    advance(47 * HOUR);
    expect(await releaseExpiredOfferHolds(deps)).toMatchObject({ released: 0 });

    advance(2 * HOUR);
    expect(await releaseExpiredOfferHolds(deps)).toMatchObject({ released: 1, skipped: 0, failed: 0 });
    expect((await deps.repos.orders.getOrThrow(order.id))).toMatchObject({ status: 'CANCELLED', offer: { status: 'RELEASED' } });
    expect(await deps.repos.payments.getOrThrow(payment.id)).toMatchObject({ status: 'FAILED' });
    expect(await deps.repos.quotations.getOrThrow(q.id)).toMatchObject({ status: 'SENT', validUntil: q.validUntil });
    expect((await deps.repos.shoppingRequests.getOrThrow(q.subjectId)).status).toBe('CUSTOMER_APPROVAL_REQUIRED');
    expect((await deps.repos.offers.findByCode('WELCOMEHOME'))!.usage).toMatchObject({ reserved: 0, reservedDiscountInr: 0 });

    // The welcome offer is still the customer's (no paid order yet), so approving again applies it again.
    const again = await approve(deps, 'u1', await deps.repos.quotations.getOrThrow(q.id));
    expect(again.order.offer).toMatchObject({ code: 'WELCOMEHOME', status: 'RESERVED' });
  });

  it('ends the hold with the quotation validity when that is sooner, and leaves the quotation expired', async () => {
    const { deps, advance } = await setup();
    await createOffer(deps, WELCOME, ADMIN);
    const q = await sentQuotation(deps, 'u1', 1);
    const { order } = await approve(deps, 'u1', q);
    expect(order.offer?.holdUntil).toBe(q.validUntil);
    advance(25 * HOUR);
    expect(await releaseExpiredOfferHolds(deps)).toMatchObject({ released: 1 });
    // Validity is not renewed: the customer asks for a new quotation (prices may have changed).
    expect((await getCustomerQuotationDetail(deps, 'u1', q.id)).status).toBe('EXPIRED');
  });

  it('leaves an order awaiting a bank transfer alone (the money may be on its way)', async () => {
    const { deps, advance } = await setup(false);
    await createOffer(deps, WELCOME, ADMIN);
    const q = await sentQuotation(deps);
    const { order, payment } = await approve(deps, 'u1', q);
    expect(payment).toMatchObject({ provider: 'MANUAL', status: 'PENDING' });
    expect(await paymentState(deps, 'u1', q.id)).toMatchObject({ bankTransfer: true, canChangeOffer: true });
    advance(3);
    expect(await releaseExpiredOfferHolds(deps)).toMatchObject({ released: 0, skipped: 1 });
    expect((await deps.repos.orders.getOrThrow(order.id))).toMatchObject({ status: 'PENDING_PAYMENT', offer: { status: 'RESERVED' } });
  });

  it('refunds an online payment that completes after its order was cancelled', async () => {
    const { deps, advance } = await setup();
    await createOffer(deps, WELCOME, ADMIN);
    const q = await sentQuotation(deps);
    const { order, payment } = await approve(deps, 'u1', q);
    advance(3);
    await releaseExpiredOfferHolds(deps);

    // The customer still had the Razorpay window open and paid.
    const ref = payment.providerReference!;
    const paid = await confirmRazorpayPayment(deps, 'u1', payment.id, { razorpay_order_id: ref, razorpay_payment_id: 'pay_LATE123abc', razorpay_signature: sign(`${ref}|pay_LATE123abc`) });
    expect(paid).toMatchObject({ status: 'REFUNDED', refundedAmount: payment.amount.amount });
    expect((await deps.repos.orders.getOrThrow(order.id)).status).toBe('CANCELLED');
    expect((await deps.repos.offers.findByCode('WELCOMEHOME'))!.usage.redeemed).toBe(0);
    const refunds = await deps.repos.refunds.listAllByOwner('u1');
    expect(refunds).toEqual([expect.objectContaining({ status: 'PROCESSED', amount: payment.amount })]);
  });
});

describe('changing the discount code after approval', () => {
  it('cancels the unpaid order, gives the code back and lets the customer approve with another code', async () => {
    const { deps } = await setup();
    const onam = await createOffer(deps, { name: 'Festival', code: 'ONAM500', benefit: { type: 'FIXED', amountInr: 50_000 } }, ADMIN);
    await createOffer(deps, { name: 'Bigger', code: 'BIGGER550', benefit: { type: 'FIXED', amountInr: 55_000 } }, ADMIN);
    const q = await sentQuotation(deps);
    const { order, payment } = await approve(deps, 'u1', q, { offerCode: 'ONAM500' });

    expect(await changeOrderOffer(deps, 'u1', order.id, actor('u1'))).toEqual({ quotationId: q.id });
    expect(await deps.repos.orders.getOrThrow(order.id)).toMatchObject({ status: 'CANCELLED', offer: { status: 'RELEASED' } });
    expect(await deps.repos.payments.getOrThrow(payment.id)).toMatchObject({ status: 'FAILED' });
    expect((await deps.repos.offers.getOrThrow(onam.id)).usage.reserved).toBe(0);

    const second = await approve(deps, 'u1', await deps.repos.quotations.getOrThrow(q.id), { offerCode: 'BIGGER550' });
    expect(second.order.offer).toMatchObject({ code: 'BIGGER550', discountInr: 55_000 });
  });

  it('is refused once the order is paid, and for someone else’s order', async () => {
    const { deps } = await setup(false);
    const q = await sentQuotation(deps);
    const { order, payment } = await approve(deps, 'u1', q);
    await expect(changeOrderOffer(deps, 'u2', order.id, actor('u2'))).rejects.toMatchObject({ statusCode: 404 });
    await recordPayment(deps, payment.id, { status: 'PAID' }, ADMIN);
    await expect(changeOrderOffer(deps, 'u1', order.id, actor('u1'))).rejects.toMatchObject({ statusCode: 400 });
    expect(await paymentState(deps, 'u1', q.id)).toMatchObject({ canChangeOffer: false });
  });

  it('works while a bank transfer is awaited: the customer decides', async () => {
    const { deps } = await setup(false);
    const q = await sentQuotation(deps);
    const { order, payment } = await approve(deps, 'u1', q);
    await changeOrderOffer(deps, 'u1', order.id, actor('u1'));
    expect(await deps.repos.payments.getOrThrow(payment.id)).toMatchObject({ status: 'FAILED' });
    expect((await deps.repos.quotations.getOrThrow(q.id)).status).toBe('SENT');
  });
});

describe('personal single-use codes', () => {
  const PERSONAL = { name: 'Win-back', benefit: { type: 'FIXED', amountInr: 30_000 }, personalCodes: true };

  it('generates unique codes that each work once, and are given back when the order is cancelled unpaid', async () => {
    const { deps } = await setup(false);
    const offer = await createOffer(deps, PERSONAL, ADMIN);
    const { items } = await generatePersonalCodes(deps, offer.id, { count: 3, prefix: 'comeback' }, ADMIN);
    expect(items).toHaveLength(3);
    expect(new Set(items.map((c) => c.code)).size).toBe(3);
    for (const c of items) expect(c.code).toMatch(/^COMEBACK-[A-HJ-NP-Z2-9]{8}$/);
    const [a, b] = items.map((c) => c.code);

    const q1 = await sentQuotation(deps, 'u1');
    const preview = await checkoutPreview(deps, 'u1', { context: { type: 'QUOTATION', quotationId: q1.id }, code: a!.toLowerCase() });
    expect(preview).toMatchObject({ discountInr: 30_000, applied: { code: a, label: `Offer ${a}`, automatic: false } });
    const { order, payment } = await approve(deps, 'u1', q1, { offerCode: a });
    expect(order.offer).toMatchObject({ code: a, personalCode: true, discountInr: 30_000 });
    expect((await listPersonalCodes(deps, offer.id)).items.find((c) => c.code === a)).toMatchObject({ status: 'RESERVED', orderId: order.id, userId: 'u1' });

    // The same code on another customer's order: already used.
    const q2 = await sentQuotation(deps, 'u2');
    await expect(approve(deps, 'u2', q2, { offerCode: a })).rejects.toMatchObject({ statusCode: 400, details: { reason: 'CODE_USED' } });
    await approve(deps, 'u2', q2, { offerCode: b });

    // u1 changes their mind before paying: the code is free again.
    await changeOrderOffer(deps, 'u1', order.id, actor('u1'));
    expect((await listPersonalCodes(deps, offer.id)).items.find((c) => c.code === a)).toMatchObject({ status: 'AVAILABLE' });
    const again = await approve(deps, 'u1', await deps.repos.quotations.getOrThrow(q1.id), { offerCode: a });
    const pay = (await deps.repos.payments.listAllByOwner('u1')).find((p) => p.orderId === again.order.id)!;
    await recordPayment(deps, pay.id, { status: 'PAID' }, ADMIN);
    expect((await listPersonalCodes(deps, offer.id)).items.find((c) => c.code === a)).toMatchObject({ status: 'REDEEMED' });
    expect(payment.id).not.toBe(pay.id);
  });

  it('needs personal codes turned on, and the code no longer works if they are turned off', async () => {
    const { deps } = await setup(false);
    const plain = await createOffer(deps, { name: 'Plain', code: 'PLAIN100', benefit: { type: 'FIXED', amountInr: 10_000 } }, ADMIN);
    await expect(generatePersonalCodes(deps, plain.id, { count: 1, prefix: 'XX' }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
    await expect(createOffer(deps, { name: 'Nothing', benefit: { type: 'FIXED', amountInr: 100 } }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
    const offer = await createOffer(deps, PERSONAL, ADMIN);
    const [c] = (await generatePersonalCodes(deps, offer.id, { count: 1, prefix: 'WB' }, ADMIN)).items;
    await deps.repos.offers.save({ ...offer, personalCodes: false });
    const q = await sentQuotation(deps);
    await expect(approve(deps, 'u1', q, { offerCode: c!.code })).rejects.toMatchObject({ statusCode: 400, details: { reason: 'NOT_ACTIVE' } });
  });
});

describe('offer uses and refunds', () => {
  async function paidOrderWith(deps: Deps, code: string) {
    const q = await sentQuotation(deps);
    const { order, payment } = await approve(deps, 'u1', q, { offerCode: code });
    await recordPayment(deps, payment.id, { status: 'PAID' }, ADMIN);
    return { q, order, payment: await deps.repos.payments.getOrThrow(payment.id) };
  }

  it('gives the use back on a full refund, but not on a partial one; the receipt keeps the discount', async () => {
    const { deps } = await setup(false);
    const offer = await createOffer(deps, { name: 'Festival', code: 'ONAM500', benefit: { type: 'FIXED', amountInr: 50_000 } }, ADMIN);
    const { q, order, payment } = await paidOrderWith(deps, 'ONAM500');
    expect((await deps.repos.offers.getOrThrow(offer.id)).usage).toMatchObject({ redeemed: 1, redeemedDiscountInr: 50_000 });

    await createRefund(deps, { paymentId: payment.id, amount: 1000, reason: 'Partial' }, ADMIN);
    expect((await deps.repos.offers.getOrThrow(offer.id)).usage.redeemed).toBe(1);

    await createRefund(deps, { paymentId: payment.id, amount: payment.amount.amount - 1000, reason: 'Cancelled by customer' }, ADMIN);
    expect((await deps.repos.offers.getOrThrow(offer.id)).usage).toMatchObject({ redeemed: 0, redeemedDiscountInr: 0 });
    const refunded = await deps.repos.orders.getOrThrow(order.id);
    expect(refunded).toMatchObject({ status: 'REFUNDED', offer: { status: 'RETURNED' } });
    expect(receiptLines(refunded, q).at(-1)).toMatchObject({ description: 'Offer ONAM500', amountInr: -50_000 });

    // The per-customer limit (1) is free again: the customer can use the code on a new order.
    const q2 = await sentQuotation(deps);
    expect((await approve(deps, 'u1', q2, { offerCode: 'ONAM500' })).order.offer?.code).toBe('ONAM500');
  });

  it('keeps the use spent when the offer says so, including a personal code', async () => {
    const { deps } = await setup(false);
    const offer = await createOffer(deps, { name: 'Apology', benefit: { type: 'FIXED', amountInr: 20_000 }, personalCodes: true, returnOnRefund: false }, ADMIN);
    const [c] = (await generatePersonalCodes(deps, offer.id, { count: 1, prefix: 'SORRY' }, ADMIN)).items;
    const { payment } = await paidOrderWith(deps, c!.code);
    await createRefund(deps, { paymentId: payment.id, amount: payment.amount.amount, reason: 'Refund' }, ADMIN);
    expect((await deps.repos.offers.getOrThrow(offer.id)).usage.redeemed).toBe(1);
    expect((await listPersonalCodes(deps, offer.id)).items[0]).toMatchObject({ status: 'REDEEMED' });
  });
});

describe('configuration', () => {
  it('uses the configured hold time', async () => {
    const { deps } = await setup();
    await updateConfig(deps, { expectedVersion: 0, offerHoldHours: 6 }, ADMIN);
    await createOffer(deps, WELCOME, ADMIN);
    const { order } = await approve(deps, 'u1', await sentQuotation(deps));
    expect(order.offer?.holdUntil).toBe('2026-12-01T15:00:00.000Z');
  });
});

describe('customer cancels an unpaid Shop order', () => {
  const shopOrder = async (deps: Deps) => {
    const p = await createProduct(deps, { slug: 'onam-hamper', name: 'Onam hamper', kind: 'HAMPER', priceInr: 199_900, stock: 5, status: 'PUBLISHED', weightGrams: 1000, restrictionFlags: [], shippingEligibility: 'ALLOWED', allowedCountries: [] }, ADMIN);
    return (await createStoreOrder(deps, 'u1', { items: [{ productId: p.id, quantity: 1 }], confirm: true }, actor('u1'))) as { order: { id: string }; payment: { id: string } };
  };

  it('cancels the order and closes its open payment', async () => {
    const { deps } = await setup();
    const { order, payment } = await shopOrder(deps);
    expect((await deps.repos.payments.getOrThrow(payment.id)).status).toBe('PENDING');
    const res = await cancelOwnUnpaidOrder(deps, 'u1', order.id, actor('u1'));
    expect(res.order.status).toBe('CANCELLED');
    expect((await deps.repos.payments.getOrThrow(payment.id)).status).toBe('FAILED');
    await expect(cancelOwnUnpaidOrder(deps, 'u1', order.id, actor('u1'))).rejects.toMatchObject({ statusCode: 400 });
  });

  it('is only for the owner, unpaid orders, and orders without a quotation', async () => {
    const { deps } = await setup();
    const { order, payment } = await shopOrder(deps);
    await expect(cancelOwnUnpaidOrder(deps, 'u2', order.id, actor('u2'))).rejects.toMatchObject({ statusCode: 404 });
    await recordPayment(deps, payment.id, { status: 'PAID' }, ADMIN);
    await expect(cancelOwnUnpaidOrder(deps, 'u1', order.id, actor('u1'))).rejects.toMatchObject({ statusCode: 400 });
    const q = await sentQuotation(deps);
    const { order: qOrder } = await approve(deps, 'u1', q);
    await expect(cancelOwnUnpaidOrder(deps, 'u1', qOrder.id, actor('u1'))).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe('admin dashboard: discounts and purchase costs', () => {
  it('reports discounts given on paid orders, and reconciles net revenue with gross sales', async () => {
    const { deps } = await setup();
    await createOffer(deps, WELCOME, ADMIN);
    const q = await sentQuotation(deps);
    const { order, payment } = await approve(deps, 'u1', q);
    const discount = order.offer!.discountInr;
    expect(discount).toBeGreaterThan(0);

    // Unpaid: nothing counted yet.
    expect((await adminDashboard(deps, {})).metrics).toMatchObject({ offerDiscountsInr: 0, paidOrders: 0 });

    await recordPayment(deps, payment!.id, { status: 'PAID' }, ADMIN);
    const m = (await adminDashboard(deps, {})).metrics;
    expect(m).toMatchObject({ paidOrders: 1, offerDiscountsInr: discount, creditUsedInr: 0, revenueInr: q.totalBase - discount, grossSalesInr: q.totalBase });
  });

  it('reports what was spent buying for personal-shopping customers', async () => {
    const { deps } = await setup();
    const q = await sentQuotation(deps);
    const sr = await deps.repos.shoppingRequests.getOrThrow(q.subjectId, 'Shopping request');
    await deps.repos.shoppingRequests.save({ ...sr, status: 'PURCHASED', priceAdjustment: { quotedProductInr: 850_000, actualProductInr: 880_000, differenceInr: 30_000, recordedAt: '2026-12-01T09:00:00.000Z', recordedBy: 'a' } });
    expect((await adminDashboard(deps, {})).metrics).toMatchObject({ personalShopperPurchasesInr: 880_000 });
  });
});
