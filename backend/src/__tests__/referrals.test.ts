import { describe, expect, it } from 'vitest';
import { attachReferral, listReferrals, myReferrals, myRewards, reviewReferral } from '../benefits';
import { updateConfig } from '../services/config';
import { checkoutPreview } from '../services/checkout-preview';
import { createRefund, recordPayment } from '../services/payments';
import { createAddress } from '../services/profile';
import { approveQuotation, createQuotation, sendQuotation } from '../services/quotations';
import { adminUpdateRequest, createShoppingRequest } from '../services/shopping';
import type { Deps } from '../services/context';
import { ADMIN, customer, testDeps } from './helpers';

const actor = (id: string) => ({ type: 'CUSTOMER' as const, id });

async function setup(opts: { referrals?: boolean; minQualifyingInr?: number; maxPerYear?: number } = {}) {
  const t = testDeps('2026-12-01T09:00:00.000Z');
  for (const id of ['priya', 'friend', 'friend2']) await customer(t.deps, id, 'IN', 'INR');
  await t.deps.repos.users.save({ ...(await t.deps.repos.users.getOrThrow('priya')), fullName: 'Priya Menon', email: 'priya@example.com', phone: '+91 98470 00001' });
  await t.deps.repos.users.save({ ...(await t.deps.repos.users.getOrThrow('friend')), email: 'friend@example.com', phone: '+91 98470 00002' });
  const c = await t.deps.repos.config.get();
  await updateConfig(t.deps, {
    expectedVersion: c.version,
    rewards: { ...c.rewards, enabled: true },
    referrals: { ...c.referrals, enabled: opts.referrals ?? true, ...(opts.minQualifyingInr !== undefined ? { minQualifyingInr: opts.minQualifyingInr } : {}), ...(opts.maxPerYear ? { maxPerYear: opts.maxPerYear } : {}) },
  }, ADMIN);
  return t;
}

/** A personal-shopping quotation with ₹1,200 of eligible fees (the service fee set to ₹1,200). */
async function sentQuotation(deps: Deps, userId: string, feesInr = 120_000) {
  const sr = await createShoppingRequest(deps, userId, { items: [{ productName: 'Saree', quantity: 1 }] }, actor(userId));
  await adminUpdateRequest(deps, sr.id, { expectedVersion: 1, status: 'REVIEWING' }, ADMIN);
  const q = await createQuotation(deps, { subjectType: 'SHOPPING_REQUEST', subjectId: sr.id, pricing: { productValueInr: 850_000, applyServiceFee: true, serviceFeeOverrideInr: feesInr } }, ADMIN);
  await sendQuotation(deps, q.id, ADMIN);
  return deps.repos.quotations.getOrThrow(q.id);
}

const approve = (deps: Deps, userId: string, q: { id: string; totalDisplay: number }, extra: Record<string, unknown> = {}) =>
  approveQuotation(deps, userId, q.id, { confirm: true, acceptTerms: true, expectedTotal: q.totalDisplay, expectedCurrency: 'INR', ...extra }, actor(userId));

async function payAndReceive(deps: Deps, order: { id: string; userId: string }, srId: string) {
  const p = (await deps.repos.payments.listAllByOwner(order.userId)).find((x) => x.orderId === order.id)!;
  await recordPayment(deps, p.id, { status: 'PAID' }, ADMIN);
  for (const status of ['PURCHASE_IN_PROGRESS', 'PURCHASED', 'RECEIVED'] as const) {
    const sr = await deps.repos.shoppingRequests.getOrThrow(srId);
    await adminUpdateRequest(deps, srId, { expectedVersion: sr.version, status }, ADMIN);
  }
  return deps.repos.payments.getOrThrow(p.id);
}

describe('referrals', () => {
  it('gives each customer a code from their first name, created once', async () => {
    const { deps } = await setup();
    const a = await myReferrals(deps, 'priya');
    expect(a).toMatchObject({ enabled: true, friendDiscountInr: 25_000, rewardInr: 25_000, canEnterCode: true });
    if (!a.enabled) throw new Error('off');
    expect(a.code).toMatch(/^PRIYA-[A-Z2-9]{3}$/);
    expect(a.linkPath).toBe(`/r/?c=${a.code}`);
    expect((await myReferrals(deps, 'priya')) as { code: string }).toMatchObject({ code: a.code });
  });

  it('the friend gets ₹250 off their first qualifying order; the referrer gets ₹250 credit when it is delivered', async () => {
    const { deps } = await setup();
    const { code } = (await myReferrals(deps, 'priya')) as { code: string };
    await attachReferral(deps, 'friend', { code: code.toLowerCase() }, actor('friend'));

    const q = await sentQuotation(deps, 'friend');
    const preview = await checkoutPreview(deps, 'friend', { context: { type: 'QUOTATION', quotationId: q.id } });
    expect(preview).toMatchObject({ discountInr: 25_000, applied: { name: 'Referral welcome', automatic: true } });
    const { order } = await approve(deps, 'friend', q);
    expect(order.offer).toMatchObject({ offerId: 'referral-welcome', discountInr: 25_000 });

    await payAndReceive(deps, order, q.subjectId);
    expect((await listReferrals(deps)).items[0]).toMatchObject({ status: 'REWARDED', orderId: order.id, referrerName: 'Priya Menon' });
    const w = await myRewards(deps, 'priya');
    expect(w.availableInr).toBe(25_000);
    expect(w.lots[0]).toMatchObject({ category: 'REFERRAL', description: expect.stringContaining(order.orderNumber) });
    expect(await myReferrals(deps, 'priya')).toMatchObject({ invited: 1, rewarded: 1 });
  });

  it('a referral code typed in the discount box records the referral with the order', async () => {
    const { deps } = await setup();
    const { code } = (await myReferrals(deps, 'priya')) as { code: string };
    const q = await sentQuotation(deps, 'friend');
    const preview = await checkoutPreview(deps, 'friend', { context: { type: 'QUOTATION', quotationId: q.id }, code });
    expect(preview).toMatchObject({ discountInr: 25_000, applied: { automatic: false }, codeStatus: { ok: true } });
    await approve(deps, 'friend', q, { offerCode: code });
    expect((await deps.repos.referrals.referralOf('friend'))).toMatchObject({ referrerId: 'priya', status: 'PENDING' });
  });

  it('refuses your own code, a second referral, an existing customer, and the same e-mail or phone', async () => {
    const { deps } = await setup();
    const { code } = (await myReferrals(deps, 'priya')) as { code: string };
    await expect(attachReferral(deps, 'priya', { code }, actor('priya'))).rejects.toMatchObject({ statusCode: 400 });
    await expect(attachReferral(deps, 'friend', { code: 'NOBODY-ZZZ' }, actor('friend'))).rejects.toMatchObject({ statusCode: 400 });

    await deps.repos.users.save({ ...(await deps.repos.users.getOrThrow('friend2')), email: 'Priya+alt@example.com' });
    await expect(attachReferral(deps, 'friend2', { code }, actor('friend2'))).rejects.toMatchObject({ message: 'You can’t use your own referral code.' });

    await attachReferral(deps, 'friend', { code }, actor('friend'));
    await expect(attachReferral(deps, 'friend', { code }, actor('friend'))).rejects.toMatchObject({ message: 'You have already been referred.' });

    // A customer who has paid an order is not new.
    const q = await sentQuotation(deps, 'priya');
    const { order } = await approve(deps, 'priya', q);
    await payAndReceive(deps, order, q.subjectId);
    const theirCode = ((await myReferrals(deps, 'friend')) as { code: string }).code;
    await expect(attachReferral(deps, 'priya', { code: theirCode }, actor('priya'))).rejects.toMatchObject({ message: expect.stringContaining('new customers') });
    const typed = await checkoutPreview(deps, 'priya', { context: { type: 'QUOTATION', quotationId: (await sentQuotation(deps, 'priya')).id }, code: theirCode });
    expect(typed.codeStatus).toMatchObject({ ok: false, reason: 'REFERRAL_NOT_ALLOWED' });
  });

  it('an order below the qualifying amount gets no referral discount and does not qualify', async () => {
    const { deps } = await setup({ minQualifyingInr: 150_000 });
    const { code } = (await myReferrals(deps, 'priya')) as { code: string };
    await attachReferral(deps, 'friend', { code }, actor('friend'));
    const q = await sentQuotation(deps, 'friend');
    const { order } = await approve(deps, 'friend', q);
    expect(order.offer?.offerId).not.toBe('referral-welcome');
    await payAndReceive(deps, order, q.subjectId);
    expect((await deps.repos.referrals.referralOf('friend'))?.status).toBe('PENDING');
  });

  it('sends a referral to review at the yearly cap or when the addresses match; staff approve or reject', async () => {
    const { deps } = await setup({ maxPerYear: 1 });
    const { code } = (await myReferrals(deps, 'priya')) as { code: string };
    for (const f of ['friend', 'friend2']) {
      await attachReferral(deps, f, { code }, actor(f));
      const q = await sentQuotation(deps, f);
      const { order } = await approve(deps, f, q);
      await payAndReceive(deps, order, q.subjectId);
    }
    const r2 = await deps.repos.referrals.referralOf('friend2');
    expect(r2).toMatchObject({ status: 'REVIEW', reason: expect.stringContaining('limit 1') });
    expect((await myRewards(deps, 'priya')).availableInr).toBe(25_000);
    await reviewReferral(deps, 'friend2', { decision: 'APPROVE' }, ADMIN);
    expect((await myRewards(deps, 'priya')).availableInr).toBe(50_000);
    expect((await deps.repos.referrals.referralOf('friend2'))?.status).toBe('REWARDED');
    await expect(reviewReferral(deps, 'friend2', { decision: 'REJECT' }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('holds a referral where the friend shares the referrer’s address', async () => {
    const { deps } = await setup();
    const address = { type: 'SHIPPING', name: 'X', phone: '+91 98470 00003', line1: '12 MG Road', city: 'Kochi', region: 'Kerala', postalCode: '682001', country: 'IN', isDefault: true };
    await createAddress(deps, 'priya', address);
    await createAddress(deps, 'friend', { ...address, line1: '12, M.G. Road' });
    const { code } = (await myReferrals(deps, 'priya')) as { code: string };
    await attachReferral(deps, 'friend', { code }, actor('friend'));
    const q = await sentQuotation(deps, 'friend');
    const { order } = await approve(deps, 'friend', q);
    await payAndReceive(deps, order, q.subjectId);
    expect(await deps.repos.referrals.referralOf('friend')).toMatchObject({ status: 'REVIEW', reason: expect.stringContaining('same delivery address') });
    await reviewReferral(deps, 'friend', { decision: 'REJECT', note: 'Same household' }, ADMIN);
    expect(await deps.repos.referrals.referralOf('friend')).toMatchObject({ status: 'REJECTED', reason: 'Same household' });
    expect((await myRewards(deps, 'priya')).availableInr).toBe(0);
  });

  it('takes the reward back when the qualifying order is fully refunded', async () => {
    const { deps } = await setup();
    const { code } = (await myReferrals(deps, 'priya')) as { code: string };
    await attachReferral(deps, 'friend', { code }, actor('friend'));
    const q = await sentQuotation(deps, 'friend');
    const { order } = await approve(deps, 'friend', q);
    const payment = await payAndReceive(deps, order, q.subjectId);
    await createRefund(deps, { paymentId: payment.id, amount: payment.amount.amount, reason: 'Returned' }, ADMIN);
    expect(await deps.repos.referrals.referralOf('friend')).toMatchObject({ status: 'REVERSED' });
    expect((await myRewards(deps, 'priya')).availableInr).toBe(0);
  });

  it('is off while referrals or credit are switched off', async () => {
    const { deps } = await setup({ referrals: false });
    expect(await myReferrals(deps, 'priya')).toEqual({ enabled: false });
    await expect(attachReferral(deps, 'friend', { code: 'PRIYA-ABC' }, actor('friend'))).rejects.toMatchObject({ statusCode: 400 });
  });
});
