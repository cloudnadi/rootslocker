import { describe, expect, it } from 'vitest';
import { ManualPaymentProvider, PaymentProviderRegistry, type PaymentProvider } from '../integrations/payments';
import { updateConfig } from '../services/config';
import { customerDashboard } from '../services/dashboard';
import { PAYMENT_START_FAILED, listCustomerPayments, retryPayment } from '../services/payments';
import { approveQuotation, createQuotation, getCustomerQuotationDetail, sendQuotation } from '../services/quotations';
import { adminUpdateRequest, createShoppingRequest } from '../services/shopping';
import type { Deps } from '../services/context';
import { ADMIN, customer, testDeps } from './helpers';

const actor = (id: string) => ({ type: 'CUSTOMER' as const, id });

/** A gateway that can be switched off, like Razorpay during an outage or with wrong keys. */
function flakyGateway() {
  const state = { down: true };
  const manual = new ManualPaymentProvider();
  const gateway: PaymentProvider = {
    code: 'GATEWAY',
    supports: () => true,
    isReady: async () => true,
    createPayment: async () => {
      if (state.down) throw new Error('Razorpay error: Authentication failed');
      return manual.createPayment();
    },
    refund: async () => ({ ok: true }),
  };
  return { state, gateway };
}

async function setup() {
  const t = testDeps('2026-11-26T09:00:00.000Z');
  const { state, gateway } = flakyGateway();
  const deps: Deps = { ...t.deps, payments: new PaymentProviderRegistry([gateway], 'GATEWAY') };
  await updateConfig(deps, { expectedVersion: 0 }, ADMIN);
  await customer(deps, 'u1', 'JP', 'JPY');
  const sr = await createShoppingRequest(deps, 'u1', { items: [{ productName: 'Saree', quantity: 1 }] }, actor('u1'));
  await adminUpdateRequest(deps, sr.id, { expectedVersion: 1, status: 'REVIEWING' }, ADMIN);
  const q = await createQuotation(deps, { subjectType: 'SHOPPING_REQUEST', subjectId: sr.id, pricing: { productValueInr: 200_000, applyServiceFee: true } }, ADMIN);
  await sendQuotation(deps, q.id, ADMIN);
  const sent = await deps.repos.quotations.getOrThrow(q.id);
  return { deps, state, q: sent };
}

describe('a payment the gateway fails to start', () => {
  it('still leaves the customer a failed payment they can see and retry, instead of an approved order with no payment', async () => {
    const { deps, q } = await setup();
    const { payment, order } = await approveQuotation(deps, 'u1', q.id, { confirm: true, acceptTerms: true, expectedTotal: q.totalDisplay, expectedCurrency: 'INR' }, actor('u1'));
    expect(payment).toMatchObject({ status: 'FAILED', failureReason: PAYMENT_START_FAILED, orderId: order.id, amount: order.amount });

    expect((await listCustomerPayments(deps, 'u1')).map((p) => p.status)).toEqual(['FAILED']);
    const detail = await getCustomerQuotationDetail(deps, 'u1', q.id);
    expect(detail).toMatchObject({ status: 'APPROVED', payment: { orderStatus: 'PENDING_PAYMENT', latest: { status: 'FAILED', failureReason: PAYMENT_START_FAILED } } });
    expect((await customerDashboard(deps, 'u1')).actionRequired.paymentsDue).toEqual([expect.objectContaining({ id: payment.id, status: 'FAILED' })]);
    expect((await deps.repos.audit.forEntity('PAYMENT', payment.id)).map((a) => a.action)).toContain('payment.start_failed');
  });

  it('retries the same payment in place: still failing adds nothing, and once the gateway is back it becomes payable', async () => {
    const { deps, state, q } = await setup();
    const { payment, order } = await approveQuotation(deps, 'u1', q.id, { confirm: true, acceptTerms: true, expectedTotal: q.totalDisplay, expectedCurrency: 'INR' }, actor('u1'));

    const stillDown = await retryPayment(deps, 'u1', { orderId: order.id });
    expect(stillDown).toMatchObject({ id: payment.id, status: 'FAILED' });

    state.down = false;
    const started = await retryPayment(deps, 'u1', { orderId: order.id });
    expect(started).toMatchObject({ id: payment.id, paymentId: payment.paymentId, status: 'PENDING', provider: 'GATEWAY' });
    expect(started.failureReason).toBeUndefined();
    expect(started.nextAction?.type).toBe('INSTRUCTIONS');
    expect(await listCustomerPayments(deps, 'u1')).toHaveLength(1);
    expect((await getCustomerQuotationDetail(deps, 'u1', q.id))).toMatchObject({ payment: { latest: { status: 'PENDING' } } });
    expect((await retryPayment(deps, 'u1', { orderId: order.id })).id).toBe(payment.id); // an open payment is returned as it is
  });

  it('lets a customer start a payment for an order left without one (from before this fix)', async () => {
    const { deps, state, q } = await setup();
    state.down = false;
    const { order, payment } = await approveQuotation(deps, 'u1', q.id, { confirm: true, acceptTerms: true, expectedTotal: q.totalDisplay, expectedCurrency: 'INR' }, actor('u1'));
    await deps.repos.payments.delete(payment.id); // what an earlier failed approval left behind: an order and no payment
    expect(await getCustomerQuotationDetail(deps, 'u1', q.id)).toMatchObject({ payment: { orderId: order.id, orderStatus: 'PENDING_PAYMENT' } });
    expect((await getCustomerQuotationDetail(deps, 'u1', q.id)) as { payment?: { latest?: unknown } }).not.toHaveProperty('payment.latest');
    const started = await retryPayment(deps, 'u1', { orderId: order.id });
    expect(started).toMatchObject({ status: 'PENDING', orderId: order.id });
  });
});
