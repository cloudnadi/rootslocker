import { describe, expect, it } from 'vitest';
import { ManualPaymentProvider, PaymentProviderRegistry, type PaymentProvider } from '../integrations/payments';
import { updateConfig } from '../services/config';
import { customerDashboard } from '../services/dashboard';
import { PAYMENT_START_FAILED, listCustomerPayments, recordPayment, retryPayment } from '../services/payments';
import { adminReopenQuotation, adminStartPayment, listPaymentIssues } from '../services/payment-recovery';
import { run as runRecovery } from '../scripts/payment-recovery';
import { approveQuotation, createQuotation, getCustomerQuotationDetail, sendQuotation } from '../services/quotations';
import { adminUpdateRequest, createShoppingRequest } from '../services/shopping';
import { createAddress } from '../services/profile';
import { adminUpdateItem, receivePackage } from '../services/locker';
import { adminUpdateShipment, requestConsolidation } from '../services/shipments';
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
  const deps: Deps = { ...t.deps, payments: new PaymentProviderRegistry([gateway, new ManualPaymentProvider()], 'GATEWAY') };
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

describe('staff payment recovery', () => {
  const approve = (deps: Deps, q: { id: string; totalDisplay: number }) =>
    approveQuotation(deps, 'u1', q.id, { confirm: true, acceptTerms: true, expectedTotal: q.totalDisplay, expectedCurrency: 'INR' }, actor('u1'));

  it('lists unpaid orders whose payment failed or never started, and lets staff start a payment for the customer', async () => {
    const { deps, state, q } = await setup();
    const { order, payment } = await approve(deps, q);
    const issues = await listPaymentIssues(deps);
    expect(issues.items).toEqual([expect.objectContaining({ issue: 'FAILED', order: expect.objectContaining({ id: order.id }), quotation: { id: q.id, quotationNumber: q.quotationNumber }, canReopen: true, customer: expect.objectContaining({ userId: 'u1', email: 'u1@example.com' }) })]);

    // Gateway still down: the payment stays failed and the issue stays listed.
    expect((await adminStartPayment(deps, order.id, ADMIN)).status).toBe('FAILED');
    state.down = false;
    const started = await adminStartPayment(deps, order.id, ADMIN);
    expect(started).toMatchObject({ id: payment.id, status: 'PENDING' });
    expect((await listPaymentIssues(deps)).items).toHaveLength(0);
    await expect(adminStartPayment(deps, order.id, ADMIN)).rejects.toThrow(/already waiting/);
    expect((await deps.repos.audit.forEntity('PAYMENT', payment.id)).map((a) => a.action)).toContain('payment.started_by_staff');
  });

  it('reopens the quotation (cancelling the unpaid order) so the customer can approve and pay again', async () => {
    const { deps, state, q } = await setup();
    const first = await approve(deps, q);
    await deps.repos.payments.delete(first.payment.id); // an order left with no payment, as before the fix
    expect((await listPaymentIssues(deps)).items).toEqual([expect.objectContaining({ issue: 'NO_PAYMENT' })]);

    await expect(adminReopenQuotation(deps, first.order.id, {}, ADMIN)).rejects.toMatchObject({ statusCode: 400 }); // a reason is required
    const { quotation, order } = await adminReopenQuotation(deps, first.order.id, { reason: 'Payment gateway was down at approval' }, ADMIN);
    expect(quotation.status).toBe('SENT');
    expect(order.status).toBe('CANCELLED');
    const sr = await deps.repos.shoppingRequests.getOrThrow(q.subjectId);
    expect(sr).toMatchObject({ status: 'CUSTOMER_APPROVAL_REQUIRED' });
    expect(sr.orderId).toBeUndefined();
    expect((await listPaymentIssues(deps)).items).toHaveLength(0);
    expect((await deps.repos.audit.forEntity('QUOTATION', q.id)).map((a) => a.action)).toContain('quotation.reopened');

    state.down = false;
    const again = await approve(deps, await deps.repos.quotations.getOrThrow(q.id));
    expect(again.payment.status).toBe('PENDING');
    expect(again.order.id).not.toBe(first.order.id);
    expect(await getCustomerQuotationDetail(deps, 'u1', q.id)).toMatchObject({ payment: { orderId: again.order.id, latest: { status: 'PENDING' } } });
  });

  it('reopens a shipment quotation: the shipment goes back to awaiting approval', async () => {
    const { deps } = await setup();
    const addr = await createAddress(deps, 'u1', { type: 'SHIPPING', name: 'A', line1: 'x', city: 'Tokyo', postalCode: '106-0032', country: 'JP', phone: '+81 90 0000 0000' });
    const u = await deps.repos.users.getOrThrow('u1');
    const item = await receivePackage(deps, { lockerId: u.lockerId!, noPhotosReason: 'test fixture', productName: 'Saree', weightGrams: 900, condition: 'GOOD' }, ADMIN);
    await adminUpdateItem(deps, item.id, { expectedVersion: item.version, shippingEligibility: 'ALLOWED' }, ADMIN);
    const { shipment } = (await requestConsolidation(deps, 'u1', { itemIds: [item.id], addressId: addr.id, acknowledgeWarnings: true }, actor('u1'))) as { shipment: { id: string } };
    let s = await deps.repos.shipments.getOrThrow(shipment.id);
    s = await adminUpdateShipment(deps, s.id, { expectedVersion: s.version, status: 'PREPARING' }, ADMIN);
    const sq = await createQuotation(deps, { subjectType: 'SHIPMENT', subjectId: s.id, pricing: { internationalShippingInr: 300000, applyPackagingFee: true } }, ADMIN);
    await sendQuotation(deps, sq.id, ADMIN);
    const { order } = await approve(deps, await deps.repos.quotations.getOrThrow(sq.id));
    expect((await deps.repos.shipments.getOrThrow(s.id)).status).toBe('PAYMENT_PENDING');

    await adminReopenQuotation(deps, order.id, { reason: 'Gateway outage' }, ADMIN);
    const back = await deps.repos.shipments.getOrThrow(s.id);
    expect(back.status).toBe('QUOTATION_PENDING');
    expect(back.orderId).toBeUndefined();
    expect((await deps.repos.quotations.getOrThrow(sq.id)).status).toBe('SENT');
  });

  it('refuses to reopen while a payment could still complete', async () => {
    const { deps, state, q } = await setup();
    state.down = false;
    const { order, payment } = await approve(deps, q);
    await expect(adminReopenQuotation(deps, order.id, { reason: 'x' }, ADMIN)).rejects.toThrow(new RegExp(`${payment.paymentId} is pending`));
    await recordPayment(deps, payment.id, { status: 'FAILED', failureReason: 'Customer will not pay this one' }, ADMIN);
    await expect(adminReopenQuotation(deps, order.id, { reason: 'Customer asked to start over' }, ADMIN)).resolves.toMatchObject({ quotation: { status: 'SENT' } });
  });
});

describe('an unpaid order whose shipment has already moved on (ORD-XFXMN2 on staging)', () => {
  async function deliveredUnpaid() {
    const t = await setup();
    const { deps } = t;
    const addr = await createAddress(deps, 'u1', { type: 'SHIPPING', name: 'A', line1: 'x', city: 'Tokyo', postalCode: '106-0032', country: 'JP', phone: '+81 90 0000 0000' });
    const u = await deps.repos.users.getOrThrow('u1');
    const item = await receivePackage(deps, { lockerId: u.lockerId!, noPhotosReason: 'test fixture', productName: 'Saree', weightGrams: 900, condition: 'GOOD' }, ADMIN);
    await adminUpdateItem(deps, item.id, { expectedVersion: item.version, shippingEligibility: 'ALLOWED' }, ADMIN);
    const { shipment } = (await requestConsolidation(deps, 'u1', { itemIds: [item.id], addressId: addr.id, acknowledgeWarnings: true }, actor('u1'))) as { shipment: { id: string } };
    let s = await deps.repos.shipments.getOrThrow(shipment.id);
    s = await adminUpdateShipment(deps, s.id, { expectedVersion: s.version, status: 'PREPARING' }, ADMIN);
    const sq = await createQuotation(deps, { subjectType: 'SHIPMENT', subjectId: s.id, pricing: { internationalShippingInr: 300000, applyPackagingFee: true } }, ADMIN);
    await sendQuotation(deps, sq.id, ADMIN);
    const sent = await deps.repos.quotations.getOrThrow(sq.id);
    const { order } = await approveQuotation(deps, 'u1', sq.id, { confirm: true, acceptTerms: true, expectedTotal: sent.totalDisplay, expectedCurrency: 'INR' }, actor('u1'));
    // What happened on staging: the shipment went all the way to delivered although the order was never paid.
    const current = await deps.repos.shipments.getOrThrow(s.id);
    await deps.repos.shipments.save({ ...current, status: 'DELIVERED' });
    return { ...t, order, quotationId: sq.id, shipment: await deps.repos.shipments.getOrThrow(s.id) };
  }

  it('says why it cannot be reopened, and refuses without changing anything', async () => {
    const { deps, order, quotationId, shipment } = await deliveredUnpaid();
    const [issue] = (await listPaymentIssues(deps)).items;
    expect(issue).toMatchObject({ canReopen: false, reopenBlockedReason: expect.stringContaining(`Shipment ${shipment.shipmentNumber} is already delivered`) });
    await expect(adminReopenQuotation(deps, order.id, { reason: 'x' }, ADMIN)).rejects.toThrow(/already delivered/);
    expect((await deps.repos.orders.getOrThrow(order.id)).status).toBe('PENDING_PAYMENT');
    expect((await deps.repos.quotations.getOrThrow(quotationId)).status).toBe('APPROVED');
  });

  it('can be settled with a bank-transfer payment, even while the gateway is down, and recorded as paid', async () => {
    const { deps, order, shipment } = await deliveredUnpaid();
    const manual = await adminStartPayment(deps, order.id, ADMIN, { manual: true });
    expect(manual).toMatchObject({ provider: 'MANUAL', status: 'PENDING', nextAction: { type: 'INSTRUCTIONS' } });
    expect((await listPaymentIssues(deps)).items).toHaveLength(0);
    await recordPayment(deps, manual.id, { status: 'PAID', providerReference: 'NEFT-123' }, ADMIN);
    expect((await deps.repos.orders.getOrThrow(order.id)).status).toBe('PAID');
    expect((await deps.repos.shipments.getOrThrow(shipment.id)).status).toBe('DELIVERED'); // left as the team set it
    expect((await deps.repos.payments.getOrThrow(manual.id)).status).toBe('PAID');
  });

  it('the script explains the refusal before asking for confirmation, and offers --manual', async () => {
    const { deps, order } = await deliveredUnpaid();
    const lines: string[] = [];
    const io = { out: (l = '') => lines.push(l), ask: async () => { throw new Error('should not ask'); }, env: { STAGE: 'staging' } };
    await runRecovery(deps, ['--by', 'ops@rootslocker.com'], io);
    expect(lines.join('\n')).toMatch(/\(cannot reopen\)[\s\S]*already delivered/);
    await expect(runRecovery(deps, ['--by', 'ops@rootslocker.com', '--order', order.orderNumber, '--reopen', '--reason', 'x', '--apply'], io)).rejects.toThrow(/cannot be reopened.*already delivered/);
    await runRecovery(deps, ['--by', 'ops@rootslocker.com', '--order', order.orderNumber, '--start', '--manual', '--apply', '--yes'], io);
    expect(lines.at(-1)).toMatch(/^DONE: bank-transfer payment PAY-\w+ is waiting/);
  });
});

describe('payments:recover script', () => {
  const io = (answers: string[] = []) => {
    const lines: string[] = [];
    return { lines, io: { out: (l = '') => lines.push(l), ask: async () => answers.shift() ?? '', env: { STAGE: 'staging', PAYMENT_PROVIDER: 'GATEWAY' } } };
  };

  it('lists the orders, does nothing on a dry run, and reopens after the order number is typed', async () => {
    const { deps, q } = await setup();
    const { order } = await approveQuotation(deps, 'u1', q.id, { confirm: true, acceptTerms: true, expectedTotal: q.totalDisplay, expectedCurrency: 'INR' }, actor('u1'));

    await expect(runRecovery(deps, [], io().io)).rejects.toThrow(/--by/);
    const list = io();
    await runRecovery(deps, ['--by', 'ops@rootslocker.com'], list.io);
    expect(list.lines.join('\n')).toMatch(new RegExp(`${order.orderNumber}.*FAILED.*u1@example.com`));
    expect(list.lines.join('\n')).toContain(`quotation ${q.quotationNumber} (can reopen)`);

    const base = ['--by', 'ops@rootslocker.com', '--order', order.orderNumber.toLowerCase(), '--reopen', '--reason', 'Gateway was down'];
    const dry = io();
    await runRecovery(deps, base, dry.io);
    expect(dry.lines.join('\n')).toContain('DRY RUN: would cancel order');
    expect((await deps.repos.quotations.getOrThrow(q.id)).status).toBe('APPROVED');

    const wrong = io(['nope']);
    await runRecovery(deps, [...base, '--apply'], wrong.io);
    expect(wrong.lines.at(-1)).toBe('Not confirmed. Nothing was changed.');
    expect((await deps.repos.quotations.getOrThrow(q.id)).status).toBe('APPROVED');

    const ok = io([order.orderNumber]);
    await runRecovery(deps, [...base, '--apply'], ok.io);
    expect(ok.lines.at(-1)).toMatch(/^DONE: quotation .* is "Awaiting approval" again/);
    expect((await deps.repos.quotations.getOrThrow(q.id)).status).toBe('SENT');
    const entry = (await deps.repos.audit.forEntity('QUOTATION', q.id)).find((a) => a.action === 'quotation.reopened');
    expect(entry).toMatchObject({ actorEmail: 'ops@rootslocker.com' });
  });

  it('starts a payment once the provider is back, and refuses without the provider settings', async () => {
    const { deps, state, q } = await setup();
    const { order } = await approveQuotation(deps, 'u1', q.id, { confirm: true, acceptTerms: true, expectedTotal: q.totalDisplay, expectedCurrency: 'INR' }, actor('u1'));
    const args = ['--by', 'ops@rootslocker.com', '--order', order.orderNumber, '--start', '--apply', '--yes'];
    await expect(runRecovery(deps, args, { ...io().io, env: { STAGE: 'staging' } })).rejects.toThrow(/payment provider settings/);
    state.down = false;
    const ok = io();
    await runRecovery(deps, args, ok.io);
    expect(ok.lines.at(-1)).toMatch(/^DONE: payment PAY-\w+ \(GATEWAY\) is ready/);
  });
});
