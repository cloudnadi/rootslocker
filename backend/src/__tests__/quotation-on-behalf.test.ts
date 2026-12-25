import { describe, expect, it } from 'vitest';
import { adminRouter } from '../api/admin-routes';
import { resolveAdminAuth } from '../auth/context';
import { createHttpHandler } from '../lib/http';
import { createOffer } from '../benefits';
import { updateConfig } from '../services/config';
import { approveQuotation, createQuotation, sendQuotation } from '../services/quotations';
import { recordPayment } from '../services/payments';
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
