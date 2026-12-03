import { describe, expect, it } from 'vitest';
import { adjustCredit, creditReport, customerRewards, expireCredit, myRewards, reconcileCredit } from '../benefits';
import { updateConfig } from '../services/config';
import { checkoutPreview } from '../services/checkout-preview';
import { changeOrderOffer, releaseExpiredOfferHolds } from '../services/offer-holds';
import { createRefund, recordPayment } from '../services/payments';
import { approveQuotation, createQuotation, sendQuotation } from '../services/quotations';
import { receiptLines } from '../services/receipts';
import { catchUpEarnings } from '../services/rewards-hooks';
import { adminUpdateRequest, createShoppingRequest } from '../services/shopping';
import type { Deps } from '../services/context';
import { ADMIN, customer, testDeps } from './helpers';

const actor = (id: string) => ({ type: 'CUSTOMER' as const, id });
const DAY = 1;

async function setup(enabled = true) {
  const t = testDeps('2026-12-01T09:00:00.000Z');
  for (const id of ['u1', 'u2']) await customer(t.deps, id, 'IN', 'INR');
  if (enabled) await updateConfig(t.deps, { expectedVersion: 0, rewards: { ...(await t.deps.repos.config.get()).rewards, enabled: true } }, ADMIN);
  return t;
}

/** A sent personal-shopping quotation: ₹8,500 product + the ₹595 personal-shopping fee (the only eligible charge). */
async function sentQuotation(deps: Deps, userId = 'u1') {
  const sr = await createShoppingRequest(deps, userId, { items: [{ productName: 'Saree', quantity: 1 }] }, actor(userId));
  await adminUpdateRequest(deps, sr.id, { expectedVersion: 1, status: 'REVIEWING' }, ADMIN);
  const q = await createQuotation(deps, { subjectType: 'SHOPPING_REQUEST', subjectId: sr.id, pricing: { productValueInr: 850_000, applyServiceFee: true } }, ADMIN);
  await sendQuotation(deps, q.id, ADMIN);
  return deps.repos.quotations.getOrThrow(q.id);
}

const approve = (deps: Deps, userId: string, q: { id: string; totalDisplay: number }, extra: Record<string, unknown> = {}) =>
  approveQuotation(deps, userId, q.id, { confirm: true, acceptTerms: true, expectedTotal: q.totalDisplay, expectedCurrency: 'INR', ...extra }, actor(userId));

async function pay(deps: Deps, orderId: string) {
  const p = (await deps.repos.payments.listAllByOwner((await deps.repos.orders.getOrThrow(orderId)).userId)).find((x) => x.orderId === orderId)!;
  await recordPayment(deps, p.id, { status: 'PAID' }, ADMIN);
  return deps.repos.payments.getOrThrow(p.id);
}

/** Moves the paid shopping request through purchase to "received in the locker". */
async function receive(deps: Deps, srId: string) {
  for (const status of ['PURCHASE_IN_PROGRESS', 'PURCHASED', 'RECEIVED'] as const) {
    const sr = await deps.repos.shoppingRequests.getOrThrow(srId);
    await adminUpdateRequest(deps, srId, { expectedVersion: sr.version, status }, ADMIN);
  }
}

const give = (deps: Deps, userId: string, rupees: number, extra: Record<string, unknown> = {}) =>
  adjustCredit(deps, userId, { direction: 'ADD', amountInr: rupees * 100, category: 'SERVICE_RECOVERY', reason: 'Sorry about the delay', ...extra }, ADMIN, true);

describe('RootsLocker Credit — earning', () => {
  it('records credit as pending when paid, and makes it available when the purchases are received', async () => {
    const { deps } = await setup();
    const q = await sentQuotation(deps);
    const { order } = await approve(deps, 'u1', q);
    expect(order.rewardsBaseInr).toBe(59_500);
    await pay(deps, order.id);
    // 1 credit per ₹20 of eligible fees: ₹595 → ₹29.
    expect((await deps.repos.orders.getOrThrow(order.id)).earning).toMatchObject({ amountInr: 2_900, status: 'PENDING' });
    expect(await myRewards(deps, 'u1')).toMatchObject({ availableInr: 0, pendingInr: 2_900 });

    await receive(deps, q.subjectId);
    const w = await myRewards(deps, 'u1');
    expect(w).toMatchObject({ availableInr: 2_900, pendingInr: 0 });
    expect(w.lots[0]).toMatchObject({ category: 'LOYALTY', remainingInr: 2_900, expiresAt: '2027-12-01T09:00:00.000Z' });
    expect(w.history.map((e) => e.type)).toEqual(['EARNED', 'EARNED_PENDING']);
  });

  it('earns nothing while credit is switched off, and refuses credit at checkout', async () => {
    const { deps } = await setup(false);
    const q = await sentQuotation(deps);
    await expect(approve(deps, 'u1', q, { creditInr: 10_000 })).rejects.toMatchObject({ statusCode: 400 });
    const { order } = await approve(deps, 'u1', q);
    await pay(deps, order.id);
    expect((await deps.repos.orders.getOrThrow(order.id)).earning).toBeUndefined();
    expect((await checkoutPreview(deps, 'u1', { context: { type: 'QUOTATION', quotationId: q.id } })) as unknown as Record<string, unknown>).not.toHaveProperty('credit');
  });

  it('the daily catch-up completes earnings whose completion was missed', async () => {
    const { deps } = await setup();
    const q = await sentQuotation(deps);
    const { order } = await approve(deps, 'u1', q);
    await pay(deps, order.id);
    const sr = await deps.repos.shoppingRequests.getOrThrow(q.subjectId);
    await deps.repos.shoppingRequests.save({ ...sr, status: 'RECEIVED' }); // written without the hook
    expect(await catchUpEarnings(deps)).toMatchObject({ completed: 1 });
    expect((await myRewards(deps, 'u1')).availableInr).toBe(2_900);
  });
});

describe('RootsLocker Credit — using it at checkout', () => {
  it('previews the most usable (20% of eligible fees), takes it off the order and spends it on payment', async () => {
    const { deps } = await setup();
    await give(deps, 'u1', 500);
    const q = await sentQuotation(deps);
    const preview = (await checkoutPreview(deps, 'u1', { context: { type: 'QUOTATION', quotationId: q.id } })) as { credit: { availableInr: number; usableInr: number } };
    expect(preview.credit).toMatchObject({ availableInr: 50_000, usableInr: 11_900 });

    const { order, payment } = await approve(deps, 'u1', q, { creditInr: 11_900 });
    expect(order.credit).toMatchObject({ amountInr: 11_900, status: 'RESERVED' });
    expect(payment.amount.amount).toBe(q.totalDisplay - 11_900);
    expect(await myRewards(deps, 'u1')).toMatchObject({ availableInr: 38_100, reservedInr: 11_900 });

    await pay(deps, order.id);
    const paid = await deps.repos.orders.getOrThrow(order.id);
    expect(paid.credit?.status).toBe('REDEEMED');
    // Earned on the fees paid other than with credit: ₹595 − ₹119 = ₹476 → ₹23.
    expect(paid.earning?.amountInr).toBe(2_300);
    expect(await myRewards(deps, 'u1')).toMatchObject({ availableInr: 38_100, reservedInr: 0 });
    expect(receiptLines(paid, q).at(-1)).toMatchObject({ description: 'RootsLocker Credit', amountInr: -11_900 });
  });

  it('refuses more than the usable amount, and nothing below the ₹100 minimum balance', async () => {
    const { deps } = await setup();
    await give(deps, 'u1', 99);
    const q = await sentQuotation(deps);
    const preview = (await checkoutPreview(deps, 'u1', { context: { type: 'QUOTATION', quotationId: q.id } })) as { credit: { usableInr: number } };
    expect(preview.credit.usableInr).toBe(0);
    await expect(approve(deps, 'u1', q, { creditInr: 5_000 })).rejects.toMatchObject({ statusCode: 409, code: 'CREDIT_CHANGED' });
    await give(deps, 'u1', 400);
    await expect(approve(deps, 'u1', q, { creditInr: 12_000 })).rejects.toMatchObject({ statusCode: 409, details: { usableInr: 11_900 } });
  });

  it('spends the credit that expires soonest first', async () => {
    const { deps, advance } = await setup();
    await give(deps, 'u1', 100, { expiryDays: 365 });
    advance(DAY);
    await give(deps, 'u1', 100, { expiryDays: 30 });
    const q = await sentQuotation(deps);
    const { order } = await approve(deps, 'u1', q, { creditInr: 11_900 });
    const lots = (await customerRewards(deps, 'u1')).lots;
    const shortLot = lots.find((l) => l.expiresAt! < '2027-01-15')!;
    expect(order.credit!.allocations[0]).toEqual({ lotId: shortLot.lotId, amountInr: 10_000 });
    expect(shortLot.remainingInr).toBe(0);
  });

  it('gives the credit back when the unpaid order is cancelled', async () => {
    const { deps } = await setup();
    await give(deps, 'u1', 500);
    const q = await sentQuotation(deps);
    const { order } = await approve(deps, 'u1', q, { creditInr: 11_900 });
    await changeOrderOffer(deps, 'u1', order.id, actor('u1'));
    expect((await deps.repos.orders.getOrThrow(order.id)).credit?.status).toBe('RELEASED');
    expect(await myRewards(deps, 'u1')).toMatchObject({ availableInr: 50_000, reservedInr: 0 });
  });

  it('an unpaid order holds the credit for 48 hours, like a discount', async () => {
    const { deps, advance } = await setup();
    await give(deps, 'u1', 500);
    const q = await sentQuotation(deps);
    const { order } = await approve(deps, 'u1', q, { creditInr: 11_900 });
    expect(order.credit?.holdUntil).toBe('2026-12-03T09:00:00.000Z');
    advance(1);
    expect(await releaseExpiredOfferHolds(deps)).toMatchObject({ released: 0 });
    advance(1.1);
    // The test customers pay by bank transfer, which the job leaves alone; close the transfer as unpaid first.
    const p = (await deps.repos.payments.listAllByOwner('u1')).find((x) => x.orderId === order.id)!;
    await recordPayment(deps, p.id, { status: 'FAILED' }, ADMIN);
    expect(await releaseExpiredOfferHolds(deps)).toMatchObject({ released: 1 });
    expect(await myRewards(deps, 'u1')).toMatchObject({ availableInr: 50_000, reservedInr: 0 });
  });

  it('never lets two checkouts spend the same credit', async () => {
    const { deps } = await setup();
    await give(deps, 'u1', 150);
    const [q1, q2] = [await sentQuotation(deps), await sentQuotation(deps)];
    const results = await Promise.allSettled([approve(deps, 'u1', q1, { creditInr: 11_900 }), approve(deps, 'u1', q2, { creditInr: 11_900 })]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const w = await myRewards(deps, 'u1');
    expect(w).toMatchObject({ availableInr: 3_100, reservedInr: 11_900 });
  });
});

describe('RootsLocker Credit — refunds', () => {
  async function paidWithCredit(deps: Deps) {
    await give(deps, 'u1', 500);
    const q = await sentQuotation(deps);
    const { order } = await approve(deps, 'u1', q, { creditInr: 11_900 });
    const payment = await pay(deps, order.id);
    await receive(deps, q.subjectId);
    return { order, payment };
  }

  it('a full refund gives back the credit used and takes back the credit earned', async () => {
    const { deps } = await setup();
    const { order, payment } = await paidWithCredit(deps);
    expect((await myRewards(deps, 'u1')).availableInr).toBe(38_100 + 2_300);
    await createRefund(deps, { paymentId: payment.id, amount: payment.amount.amount, reason: 'Cancelled' }, ADMIN);
    const o = await deps.repos.orders.getOrThrow(order.id);
    expect(o.credit).toMatchObject({ status: 'RETURNED', returnedInr: 11_900 });
    expect(o.earning).toMatchObject({ status: 'REVERSED', reversedInr: 2_300 });
    expect((await myRewards(deps, 'u1')).availableInr).toBe(50_000);
  });

  it('a partial refund moves both in proportion', async () => {
    const { deps } = await setup();
    const { order, payment } = await paidWithCredit(deps);
    await createRefund(deps, { paymentId: payment.id, amount: Math.round(payment.amount.amount / 2), reason: 'Half' }, ADMIN);
    const o = await deps.repos.orders.getOrThrow(order.id);
    expect(o.credit).toMatchObject({ status: 'REDEEMED', returnedInr: 5_900 });
    expect(o.earning).toMatchObject({ status: 'AVAILABLE', reversedInr: 1_100 });
    expect((await myRewards(deps, 'u1')).availableInr).toBe(38_100 + 2_300 + 5_900 - 1_100);
  });
});

describe('RootsLocker Credit — expiry, adjustments and reports', () => {
  it('expires credit after 12 months, reminding the customer 30 days before', async () => {
    const { deps, advance } = await setup();
    await give(deps, 'u1', 300);
    advance(340);
    expect(await expireCredit(deps)).toMatchObject({ expiredLots: 0, reminded: 1 });
    expect(await expireCredit(deps)).toMatchObject({ reminded: 0 }); // once
    expect((await myRewards(deps, 'u1')).expiringSoon).toMatchObject({ amountInr: 30_000 });
    advance(26);
    expect(await expireCredit(deps)).toMatchObject({ expiredLots: 1, expiredInr: 30_000 });
    const w = await myRewards(deps, 'u1');
    expect(w.availableInr).toBe(0);
    expect(w.history[0]).toMatchObject({ type: 'EXPIRED', amountInr: 30_000 });
  });

  it('needs the finance permission above ₹2,000; removing never goes below zero', async () => {
    const { deps } = await setup();
    await expect(adjustCredit(deps, 'u1', { direction: 'ADD', amountInr: 250_000, category: 'PROMOTIONAL', reason: 'Big gesture' }, ADMIN, false)).rejects.toMatchObject({ statusCode: 403 });
    await give(deps, 'u1', 300);
    await expect(adjustCredit(deps, 'u1', { direction: 'REMOVE', amountInr: 40_000, category: 'PROMOTIONAL', reason: 'Correction' }, ADMIN, true)).rejects.toMatchObject({ statusCode: 400 });
    await adjustCredit(deps, 'u1', { direction: 'REMOVE', amountInr: 10_000, category: 'PROMOTIONAL', reason: 'Correction' }, ADMIN, true);
    expect((await myRewards(deps, 'u1')).availableInr).toBe(20_000);
    await expect(adjustCredit(deps, 'u1', { direction: 'ADD', amountInr: 1_050, category: 'PROMOTIONAL', reason: 'Paise' }, ADMIN, true)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('reports outstanding credit by expiry month, and the nightly check repairs a wrong cached balance', async () => {
    const { deps } = await setup();
    await give(deps, 'u1', 300);
    await give(deps, 'u2', 200, { expiryDays: 60 });
    const r = await creditReport(deps, '2026-12-01', '2026-12-31');
    expect(r.outstandingByExpiryMonth).toEqual([{ month: '2027-01', amountInr: 20_000 }, { month: '2027-12', amountInr: 30_000 }]);
    expect(r.months).toEqual([expect.objectContaining({ month: '2026-12', issuedInr: 50_000 })]);

    const acc = await deps.repos.credit.account('u1', '2026-12-01T09:00:00.000Z');
    await deps.repos.credit.transact([deps.repos.credit.accountOp({ ...acc, availableInr: 1 }, '2026-12-01T09:00:00.000Z').op]);
    expect(await reconcileCredit(deps)).toMatchObject({ accounts: 2, repaired: 1 });
    expect((await myRewards(deps, 'u1')).availableInr).toBe(30_000);
  });
});
