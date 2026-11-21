import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Order } from '@rootslocker/shared';
import { ManualPaymentProvider, PaymentProviderRegistry } from '../integrations/payments';
import { isConfigured, RazorpayPaymentProvider, razorpayCredentialLoader, type RazorpayCredentials } from '../integrations/razorpay';
import { confirmRazorpayPayment, createRefund, handlePaymentWebhook, listCustomerPayments, recordPayment, startPayment, switchToOnlinePayment } from '../services/payments';
import { ADMIN, customer, testDeps } from './helpers';

const CREDS: RazorpayCredentials = { keyId: 'rzp_test_abc123', keySecret: 'key_secret_test', webhookSecret: 'whsec_test' };
const sign = (payload: string, secret: string) => createHmac('sha256', secret).update(payload).digest('hex');

/** Fake Razorpay REST API recording each call. */
function fakeApi() {
  const calls: Array<{ url: string; body: Record<string, unknown>; auth: string }> = [];
  let n = 0;
  const http = (async (url: string, init: { body: string; headers: Record<string, string> }) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    calls.push({ url, body, auth: init.headers.authorization! });
    if (url.endsWith('/orders')) return new Response(JSON.stringify({ id: `order_TEST${++n}xyz`, amount: body.amount, currency: body.currency }), { status: 200 });
    if (url.includes('/refund')) return new Response(JSON.stringify({ id: 'rfnd_TEST1', status: 'processed' }), { status: 200 });
    return new Response(JSON.stringify({ error: { description: 'not found' } }), { status: 404 });
  }) as unknown as typeof fetch;
  return { http, calls };
}

function setup(creds: RazorpayCredentials | null = CREDS) {
  const api = fakeApi();
  const razorpay = new RazorpayPaymentProvider(async () => creds, ['INR'], api.http);
  const t = testDeps();
  const deps = { ...t.deps, payments: new PaymentProviderRegistry([razorpay, new ManualPaymentProvider()], 'RAZORPAY') };
  return { deps, api, email: t.email };
}

async function inrOrder(deps: ReturnType<typeof setup>['deps'], amount = 250000) {
  await customer(deps, 'u1', 'IN', 'INR');
  const now = deps.clock.now().toISOString();
  const order: Order = {
    id: 'ord-1', orderNumber: 'ORD-TEST-1', userId: 'u1', transactionType: 'STORE_ORDER', status: 'PENDING_PAYMENT',
    amount: { amount, currency: 'INR' }, baseAmountInr: amount, exchangeRate: 1, createdAt: now, updatedAt: now, version: 1,
  };
  await deps.repos.orders.create(order);
  return order;
}

const checkoutResult = (orderId: string, paymentId = 'pay_TEST123abc') => ({
  razorpay_order_id: orderId,
  razorpay_payment_id: paymentId,
  razorpay_signature: sign(`${orderId}|${paymentId}`, CREDS.keySecret),
});

const webhook = (event: string, entity: Record<string, unknown>) => {
  const raw = JSON.stringify({ event, payload: { payment: { entity } } });
  return { raw, headers: { 'x-razorpay-signature': sign(raw, CREDS.webhookSecret) } };
};

describe('Razorpay provider', () => {
  it('treats missing or PLACEHOLDER credentials as not configured', async () => {
    expect(isConfigured(CREDS)).toBe(true);
    expect(isConfigured({ keyId: 'rzp_test_PLACEHOLDER', keySecret: 'PLACEHOLDER', webhookSecret: 'PLACEHOLDER' })).toBe(false);
    expect(isConfigured({ keyId: 'rzp_test_x', keySecret: '', webhookSecret: 'w' })).toBe(false);
    expect(await razorpayCredentialLoader({})()).toBeNull();
    expect(await razorpayCredentialLoader({ RAZORPAY_KEY_ID: 'rzp_test_x', RAZORPAY_KEY_SECRET: 's', RAZORPAY_WEBHOOK_SECRET: 'w' })()).toMatchObject({ keyId: 'rzp_test_x' });
  });

  it('falls back to manual payment while keys are placeholders, and for unsupported currencies', async () => {
    const { deps } = setup(null);
    const order = await inrOrder(deps);
    const p = await startPayment(deps, order, 'u1@example.com');
    expect(p.provider).toBe('MANUAL');
    expect(p.nextAction?.type).toBe('INSTRUCTIONS');
    const ready = setup();
    expect((await ready.deps.payments.forCurrency('JPY')).code).toBe('MANUAL');
    expect(await ready.deps.payments.status()).toEqual([
      { code: 'RAZORPAY', isDefault: true, ready: true },
      { code: 'MANUAL', isDefault: false, ready: true },
    ]);
  });

  it('creates a Razorpay order for the exact amount and returns checkout details without secrets', async () => {
    const { deps, api } = setup();
    const order = await inrOrder(deps, 199900);
    const p = await startPayment(deps, order, 'u1@example.com');
    expect(p).toMatchObject({ provider: 'RAZORPAY', status: 'PENDING', providerReference: 'order_TEST1xyz' });
    expect(p.nextAction).toEqual({ type: 'CHECKOUT', checkout: { provider: 'RAZORPAY', keyId: 'rzp_test_abc123', orderId: 'order_TEST1xyz', amount: 199900, currency: 'INR' } });
    expect(JSON.stringify(p)).not.toContain(CREDS.keySecret);
    expect(api.calls[0]).toMatchObject({ url: 'https://api.razorpay.com/v1/orders', body: { amount: 199900, currency: 'INR', receipt: 'ORD-TEST-1', notes: { paymentId: p.id } } });
    expect(api.calls[0]!.auth).toBe(`Basic ${Buffer.from('rzp_test_abc123:key_secret_test').toString('base64')}`);
  });
});

describe('Razorpay checkout confirmation', () => {
  it('marks the payment and order paid only with a valid signature', async () => {
    const { deps, email } = setup();
    const order = await inrOrder(deps);
    const p = await startPayment(deps, order, 'u1@example.com');
    const forged = { ...checkoutResult(p.providerReference!), razorpay_signature: 'a'.repeat(64) };
    await expect(confirmRazorpayPayment(deps, 'u1', p.id, forged)).rejects.toMatchObject({ statusCode: 400 });
    expect((await deps.repos.payments.get(p.id))!.status).toBe('PENDING');

    const paid = await confirmRazorpayPayment(deps, 'u1', p.id, checkoutResult(p.providerReference!));
    expect(paid).toMatchObject({ status: 'PAID', providerPaymentId: 'pay_TEST123abc', nextAction: { type: 'NONE' } });
    expect((await deps.repos.orders.get(order.id))!.status).toBe('PAID');
    expect(email.outbox.some((m) => /payment/i.test(m.subject))).toBe(true);
    // Idempotent: the browser may retry after the webhook already confirmed it.
    expect((await confirmRazorpayPayment(deps, 'u1', p.id, checkoutResult(p.providerReference!))).status).toBe('PAID');
  });

  it('rejects a signature for another order, and other customers’ payments', async () => {
    const { deps } = setup();
    const p = await startPayment(deps, await inrOrder(deps), 'u1@example.com');
    await expect(confirmRazorpayPayment(deps, 'u1', p.id, checkoutResult('order_OTHER999xyz'))).rejects.toMatchObject({ statusCode: 400 });
    await customer(deps, 'u2', 'IN', 'INR');
    await expect(confirmRazorpayPayment(deps, 'u2', p.id, checkoutResult(p.providerReference!))).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('Razorpay webhook', () => {
  it('confirms a captured payment once, even when delivered repeatedly', async () => {
    const { deps } = setup();
    const p = await startPayment(deps, await inrOrder(deps, 250000), 'u1@example.com');
    const entity = { id: 'pay_WEBHOOK1abc', order_id: p.providerReference, amount: 250000, currency: 'INR', status: 'captured', notes: { paymentId: p.id } };
    const captured = webhook('payment.captured', entity);
    expect(await handlePaymentWebhook(deps, 'RAZORPAY', captured.headers, captured.raw)).toEqual({ received: true });
    const orderPaid = webhook('order.paid', entity);
    expect(await handlePaymentWebhook(deps, 'RAZORPAY', orderPaid.headers, orderPaid.raw)).toEqual({ received: true });
    const saved = (await deps.repos.payments.get(p.id))!;
    expect(saved).toMatchObject({ status: 'PAID', providerPaymentId: 'pay_WEBHOOK1abc' });
    const actions = (await deps.repos.audit.recent({ limit: 20 })).items.map((a) => a.action);
    expect(actions.filter((a) => a === 'payment.paid')).toHaveLength(1);
  });

  it('rejects bad signatures and never marks a mismatched amount as paid', async () => {
    const { deps } = setup();
    const p = await startPayment(deps, await inrOrder(deps, 250000), 'u1@example.com');
    const entity = { id: 'pay_X1abcdef', order_id: p.providerReference, amount: 100, currency: 'INR', status: 'captured', notes: { paymentId: p.id } };
    const w = webhook('payment.captured', entity);
    await expect(handlePaymentWebhook(deps, 'RAZORPAY', { 'x-razorpay-signature': 'f'.repeat(64) }, w.raw)).rejects.toMatchObject({ statusCode: 401 });
    expect(await handlePaymentWebhook(deps, 'RAZORPAY', w.headers, w.raw)).toEqual({ received: true, ignored: true });
    expect((await deps.repos.payments.get(p.id))!.status).toBe('PENDING');
    expect((await deps.repos.audit.recent({ limit: 5 })).items.map((a) => a.action)).toContain('payment.amount_mismatch');
  });

  it('keeps the payment open after a failed attempt so the customer can retry', async () => {
    const { deps } = setup();
    const p = await startPayment(deps, await inrOrder(deps), 'u1@example.com');
    const w = webhook('payment.failed', { id: 'pay_FAIL1abcd', order_id: p.providerReference, amount: 250000, currency: 'INR', status: 'failed', error_description: 'Card declined', notes: { paymentId: p.id } });
    await handlePaymentWebhook(deps, 'RAZORPAY', w.headers, w.raw);
    expect(await deps.repos.payments.get(p.id)).toMatchObject({ status: 'PENDING', failureReason: 'Card declined', nextAction: { type: 'CHECKOUT' } });
  });
});

describe('Razorpay refunds', () => {
  it('refunds through Razorpay using the captured payment id', async () => {
    const { deps, api } = setup();
    const p = await startPayment(deps, await inrOrder(deps, 250000), 'u1@example.com');
    await confirmRazorpayPayment(deps, 'u1', p.id, checkoutResult(p.providerReference!));
    const { payment } = await createRefund(deps, { paymentId: p.id, amount: 50000, reason: 'Item unavailable' }, ADMIN);
    expect(payment).toMatchObject({ status: 'PARTIALLY_REFUNDED', refundedAmount: 50000 });
    expect(api.calls.at(-1)).toMatchObject({ url: 'https://api.razorpay.com/v1/payments/pay_TEST123abc/refund', body: { amount: 50000 } });
  });
});

describe('"Pay online instead": moving a manual payment to Razorpay', () => {
  /** A payment created while Razorpay had no keys (so it is MANUAL), then the keys arrive. */
  async function manualThenReady() {
    let creds: RazorpayCredentials | null = null;
    const api = fakeApi();
    const razorpay = new RazorpayPaymentProvider(async () => creds, ['INR'], api.http);
    const t = testDeps();
    const deps = { ...t.deps, payments: new PaymentProviderRegistry([razorpay, new ManualPaymentProvider()], 'RAZORPAY') };
    const order = await inrOrder(deps);
    const manual = await startPayment(deps, order, 'u1@example.com');
    expect(manual.provider).toBe('MANUAL');
    return { deps, api, order, manual, keysArrive: () => { creds = CREDS; } };
  }

  it('is only offered when Razorpay is ready and supports the payment currency', async () => {
    const { deps, manual, keysArrive } = await manualThenReady();
    expect((await listCustomerPayments(deps, 'u1'))[0]!.canPayOnline).toBe(false); // still placeholders
    await expect(switchToOnlinePayment(deps, 'u1', manual.id)).rejects.toMatchObject({ statusCode: 400 });
    keysArrive();
    expect((await listCustomerPayments(deps, 'u1'))[0]!.canPayOnline).toBe(true);
  });

  it('creates a Razorpay order for the same amount, keeps the payment, and lets the customer pay it', async () => {
    const { deps, api, manual, keysArrive } = await manualThenReady();
    keysArrive();
    const switched = await switchToOnlinePayment(deps, 'u1', manual.id);
    expect(switched).toMatchObject({ id: manual.id, paymentId: manual.paymentId, provider: 'RAZORPAY', status: 'PENDING', amount: manual.amount });
    expect(switched.nextAction).toMatchObject({ type: 'CHECKOUT', checkout: { provider: 'RAZORPAY', keyId: CREDS.keyId, amount: 250000, currency: 'INR' } });
    expect(JSON.parse(JSON.stringify(api.calls[0]!.body))).toMatchObject({ amount: 250000, currency: 'INR', notes: { paymentId: manual.id } });
    expect(api.calls).toHaveLength(1);
    expect((await listCustomerPayments(deps, 'u1'))[0]!.canPayOnline).toBe(false); // already online
    // Asking again does not create a second Razorpay order.
    expect((await switchToOnlinePayment(deps, 'u1', manual.id)).providerReference).toBe(switched.providerReference);
    expect(api.calls).toHaveLength(1);
    // The normal confirmation then marks it paid.
    const done = await confirmRazorpayPayment(deps, 'u1', manual.id, checkoutResult(switched.providerReference!));
    expect(done.status).toBe('PAID');
    expect((await deps.repos.audit.forEntity('PAYMENT', manual.id)).some((a) => a.action === 'payment.switched_to_online')).toBe(true);
  });

  it('refuses a paid payment, another customer\'s payment, and an order that no longer needs payment', async () => {
    const { deps, manual, keysArrive } = await manualThenReady();
    keysArrive();
    await customer(deps, 'u2', 'IN', 'INR');
    await expect(switchToOnlinePayment(deps, 'u2', manual.id)).rejects.toMatchObject({ statusCode: 404 });
    await recordPayment(deps, manual.id, { status: 'PAID' }, ADMIN);
    await expect(switchToOnlinePayment(deps, 'u1', manual.id)).rejects.toThrow(/already paid/);
  });
});
