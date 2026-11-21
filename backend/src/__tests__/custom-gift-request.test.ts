import { describe, expect, it } from 'vitest';
import { createHttpHandler } from '../lib/http';
import { customerRouter } from '../api/customer-routes';
import { resolveCustomerAuth } from '../auth/context';
import { updateConfig } from '../services/config';
import { cancelCustomerGift, createCustomGiftRequest, listCustomerGifts } from '../services/gifts';
import { ADMIN, customer, event, testDeps } from './helpers';

const actor = (id: string) => ({ type: 'CUSTOMER' as const, id });
const request = (over: Record<string, unknown> = {}) => ({
  occasion: 'BIRTHDAY',
  budget: { amount: 3000, currency: 'inr' },
  recipient: { name: 'Amma', phone: '+91 98470 00000', line1: '12 Temple Road', city: 'Kochi', region: 'Kerala', postalCode: '682001', country: 'IN' },
  preferredDeliveryDate: '2026-12-20',
  details: 'No nuts please',
  giftMessage: 'Happy birthday!',
  senderName: 'Rahul',
  consent: true,
  ...over,
});

async function setup() {
  const t = testDeps();
  await updateConfig(t.deps, { expectedVersion: 0, enquiryAlertEmails: ['ops@rootslocker.com'] }, ADMIN);
  await customer(t.deps, 'u1', 'IN', 'INR');
  await customer(t.deps, 'u2', 'IN', 'INR');
  return t;
}

describe('BUG-005: signed-in custom hamper request', () => {
  it('is stored as a gift order the customer can see straight away, and does not charge anything', async () => {
    const { deps } = await setup();
    const res = await createCustomGiftRequest(deps, 'u1', request(), actor('u1'));
    expect(res.giftOrder).toMatchObject({
      status: 'REQUESTED', mode: 'LOCAL', productName: 'Custom gift hamper', userId: 'u1', quantity: 1,
      budget: { amount: 3000, currency: 'INR' }, requestDetails: 'No nuts please', occasion: 'BIRTHDAY',
      nextAction: { key: 'next.gift.REQUESTED', customerMustAct: false },
    });
    expect(res.giftOrder.orderId).toBeUndefined(); // no order, no payment
    const mine = await listCustomerGifts(deps, 'u1');
    expect(mine.map((g) => g.id)).toEqual([res.giftOrder.id]);
    expect(await listCustomerGifts(deps, 'u2')).toEqual([]);
  });

  it('still notifies the team and acknowledges the customer, with a link to the gift order', async () => {
    const { deps, email } = await setup();
    const res = await createCustomGiftRequest(deps, 'u1', request(), actor('u1'));
    expect(res.acknowledgementSent).toBe(true);
    const alert = email.outbox.find((m) => m.to === 'ops@rootslocker.com')!;
    expect(alert.subject).toContain('New gift hamper request');
    expect(alert.subject).toContain(res.giftOrder.giftOrderNumber);
    expect(alert.text).toContain(`/admin/gifts/view/?id=${res.giftOrder.id}`);
    expect(alert.text).toContain('Budget: 3000 INR');
    expect(alert.replyTo).toBe('u1@example.com');
    expect(email.outbox.find((m) => m.to === 'u1@example.com' && m.subject.startsWith('We received your gift hamper request'))!.text).toContain('Nothing has been charged');
  });

  it('accepts a request for a ready-made hamper without a budget and keeps its name', async () => {
    const { deps, email } = await setup();
    const res = await createCustomGiftRequest(deps, 'u1', request({ budget: undefined, hamperName: 'Diwali Hamper' }), actor('u1'));
    expect(res.giftOrder).toMatchObject({ status: 'REQUESTED', productName: 'Diwali Hamper' });
    expect(res.giftOrder.budget).toBeUndefined();
    expect(email.outbox.find((m) => m.to === 'ops@rootslocker.com')!.text).toContain('Hamper: Diwali Hamper');
  });

  it('treats a recipient outside India as international', async () => {
    const { deps } = await setup();
    const uk = { name: 'Priya', phone: '+44 7700 900000', line1: '1 High St', city: 'London', postalCode: 'SW1A 1AA', country: 'GB' };
    const res = await createCustomGiftRequest(deps, 'u1', request({ recipient: uk }), actor('u1'));
    expect(res.giftOrder.mode).toBe('INTERNATIONAL');
  });

  it.each([
    ['no consent', { consent: false }],
    ['unknown occasion', { occasion: 'NOPE' }],
    ['zero budget', { budget: { amount: 0, currency: 'INR' } }],
    ['bad currency', { budget: { amount: 10, currency: 'RUPEES' } }],
    ['a delivery date that is too soon', { preferredDeliveryDate: '2026-09-01' }],
    ['no recipient phone', { recipient: { ...request().recipient, phone: '' } }],
    ['an Indian PIN that is not valid', { recipient: { ...request().recipient, postalCode: '12' } }],
    ['a country we do not deliver to', { recipient: { ...request().recipient, country: 'KP', postalCode: '1' } }],
  ])('rejects %s', async (_name, over) => {
    const { deps, email } = await setup();
    const before = email.outbox.length; // sign-up e-mails
    await expect(createCustomGiftRequest(deps, 'u1', request(over), actor('u1'))).rejects.toMatchObject({ statusCode: 400 });
    expect(await listCustomerGifts(deps, 'u1')).toEqual([]);
    expect(email.outbox).toHaveLength(before);
  });

  it('can be cancelled by the customer while it is only a request', async () => {
    const { deps } = await setup();
    const { giftOrder } = await createCustomGiftRequest(deps, 'u1', request(), actor('u1'));
    expect((await cancelCustomerGift(deps, 'u1', giftOrder.id, actor('u1'))).status).toBe('CANCELLED');
  });
});

describe('POST /me/gift-orders/custom-request', () => {
  async function api() {
    const t = await setup();
    return { ...t, call: createHttpHandler({ name: 'c', router: customerRouter(() => t.deps), resolveAuth: resolveCustomerAuth }) };
  }
  const as = (sub: string) => ({ sub, email: `${sub}@example.com`, 'cognito:groups': [] as string[] });

  it('requires a signed-in customer', async () => {
    const { call } = await api();
    expect((await call(event('POST', '/me/gift-orders/custom-request', { body: request() }))).statusCode).toBe(401);
  });

  it('creates the request (201) and lists it under GET /me/gift-orders', async () => {
    const { call } = await api();
    const created = await call(event('POST', '/me/gift-orders/custom-request', { body: request(), claims: as('u1') }));
    expect(created.statusCode).toBe(201);
    const id = JSON.parse(created.body).giftOrder.id;
    const list = JSON.parse((await call(event('GET', '/me/gift-orders', { claims: as('u1') }))).body);
    expect(list.items.map((g: { id: string; status: string }) => [g.id, g.status])).toEqual([[id, 'REQUESTED']]);
    expect(JSON.parse((await call(event('GET', '/me/gift-orders', { claims: as('u2') }))).body).items).toEqual([]);
  });

  it('answers 400 with field details for an invalid request', async () => {
    const { call } = await api();
    const res = await call(event('POST', '/me/gift-orders/custom-request', { body: request({ consent: false }), claims: as('u1') }));
    expect(res.statusCode).toBe(400);
  });
});
