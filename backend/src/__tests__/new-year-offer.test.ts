import { describe, expect, it } from 'vitest';
import { NEW_YEAR_HANDLING_OFFER_ID, NEW_YEAR_SHOPPING_OFFER_ID, inNewYearWindow, newYearOfferSettings, type NewYearOfferSettings } from '@rootslocker/shared';
import { newYearOverview, sendNewYearOffer, testNewYearOffer, unsubscribeFromMarketing } from '../benefits';
import { marketingUnsubscribeUrl, newYearDeadline } from '../benefits/new-year';
import { checkoutPreview } from '../services/checkout-preview';
import { updateConfig } from '../services/config';
import type { Deps } from '../services/context';
import { adminUpdateItem, receivePackage } from '../services/locker';
import { updateProfile } from '../services/profile';
import { approveQuotation, approveQuotationOnBehalf, createQuotation, previewApprovalOnBehalf, sendQuotation } from '../services/quotations';
import { adminUpdateShipment, requestConsolidation } from '../services/shipments';
import { adminUpdateRequest, createShoppingRequest } from '../services/shopping';
import { ADMIN, addShippingAddress, customer, testDeps } from './helpers';

const actor = (id: string) => ({ type: 'CUSTOMER' as const, id });
const ADDRESS = '20/164, Kadalundi, Kozhikode, Kerala 673302, India';

async function enable(deps: Deps, patch: Partial<NewYearOfferSettings> = {}) {
  const config = await deps.repos.config.get();
  await updateConfig(deps, { expectedVersion: config.version, newYearOffer: { ...newYearOfferSettings(config), enabled: true, ...patch }, business: { ...config.business, registeredAddress: ADDRESS } }, ADMIN);
}

/** A customer who ticked news and offers (or not). */
async function subscriber(deps: Deps, id: string, marketing = true) {
  const u = await customer(deps, id);
  return deps.repos.users.save({ ...u, notificationPreferences: { ...u.notificationPreferences, marketing } });
}

const request = (deps: Deps, id: string) => createShoppingRequest(deps, id, { items: [{ productName: 'Saree', quantity: 1 }] }, actor(id));

async function shoppingQuote(deps: Deps, requestId: string) {
  await adminUpdateRequest(deps, requestId, { expectedVersion: 1, status: 'REVIEWING' }, ADMIN);
  const q = await createQuotation(deps, { subjectType: 'SHOPPING_REQUEST', subjectId: requestId, pricing: { productValueInr: 500_000, applyServiceFee: true } }, ADMIN);
  await sendQuotation(deps, q.id, ADMIN);
  return deps.repos.quotations.getOrThrow(q.id);
}

const preview = (deps: Deps, userId: string, quotationId: string, code?: string) => checkoutPreview(deps, userId, { context: { type: 'QUOTATION', quotationId }, code });

describe('New Year offer: which requests count', () => {
  it('covers whole days in India, to the last millisecond', () => {
    const s = newYearOfferSettings({});
    expect(inNewYearWindow(s, '2026-12-24T18:29:59.999Z')).toBe(false);
    expect(inNewYearWindow(s, '2026-12-24T18:30:00.000Z')).toBe(true);
    expect(inNewYearWindow(s, '2026-12-31T18:29:59.999Z')).toBe(true);
    expect(inNewYearWindow(s, '2026-12-31T18:30:00.000Z')).toBe(false);
  });

  it('states the deadline in India and elsewhere', () => {
    expect(newYearDeadline({ endsOn: '2026-12-31' })).toEqual({
      india: '31 December 2026, 23:59 IST',
      elsewhere: '22:29 on 31 December in the UAE, 18:29 on 31 December in the UK, 13:29 on 31 December in New York, 03:29 on 1 January in Japan',
    });
  });
});

describe('New Year offer at checkout', () => {
  it('makes personal shopping free for a request made during the offer, even when approved after it ends', async () => {
    const { deps, advance } = testDeps('2026-12-31T18:00:00.000Z');
    await enable(deps);
    await customer(deps, 'u1');
    const sr = await request(deps, 'u1');
    advance(3);
    const q = await shoppingQuote(deps, sr.id);
    const fee = q.lines.find((l) => l.code === 'SERVICE_FEE')!.amount;
    expect(fee).toBeGreaterThan(0);
    expect(await preview(deps, 'u1', q.id)).toMatchObject({ discountInr: fee, applied: { offerId: NEW_YEAR_SHOPPING_OFFER_ID, label: 'New Year offer', automatic: true } });
    const { order } = await approveQuotation(deps, 'u1', q.id, { confirm: true, acceptTerms: true, expectedTotal: q.totalDisplay, expectedCurrency: 'INR', expectedDiscountInr: fee }, actor('u1'));
    expect(order.offer).toMatchObject({ offerId: NEW_YEAR_SHOPPING_OFFER_ID, discountInr: fee, status: 'RESERVED' });
    expect(order.baseAmountInr).toBe(q.totalBase - fee);
  });

  it('applies when staff approve the quotation for the customer, unless they paid the full price', async () => {
    const { deps } = testDeps('2026-12-26T09:00:00.000Z');
    await enable(deps);
    for (const id of ['u1', 'u2']) await customer(deps, id);
    const onBehalf = (q: { id: string; totalDisplay: number }, expectedDiscountInr: number, applyOffers: boolean) =>
      approveQuotationOnBehalf(deps, q.id, { confirm: true, reason: 'Paid by UPI', expectedTotal: q.totalDisplay, expectedDiscountInr, applyOffers, payment: 'RECEIVED', method: 'UPI' }, ADMIN, true);
    const q1 = await shoppingQuote(deps, (await request(deps, 'u1')).id);
    const fee = q1.lines.find((l) => l.code === 'SERVICE_FEE')!.amount;
    expect(await previewApprovalOnBehalf(deps, q1.id, {})).toMatchObject({ discountInr: fee, applied: { offerId: NEW_YEAR_SHOPPING_OFFER_ID } });
    expect((await onBehalf(q1, fee, true)).payment).toMatchObject({ status: 'PAID', amount: { amount: q1.totalDisplay - fee } });
    const q2 = await shoppingQuote(deps, (await request(deps, 'u2')).id);
    expect((await onBehalf(q2, 0, false)).payment).toMatchObject({ status: 'PAID', amount: { amount: q2.totalDisplay } });
  });

  it('gives a customer the discount on every request made during the offer', async () => {
    const { deps } = testDeps('2026-12-26T09:00:00.000Z');
    await enable(deps);
    await customer(deps, 'u1');
    for (let i = 0; i < 2; i++) {
      const q = await shoppingQuote(deps, (await request(deps, 'u1')).id);
      const { order } = await approveQuotation(deps, 'u1', q.id, { confirm: true, acceptTerms: true, expectedTotal: q.totalDisplay, expectedCurrency: 'INR' }, actor('u1'));
      expect(order.offer?.offerId).toBe(NEW_YEAR_SHOPPING_OFFER_ID);
    }
  });

  it('gives nothing for a request made before or after the offer, or while it is switched off', async () => {
    const { deps, advance } = testDeps('2026-12-24T09:00:00.000Z');
    await enable(deps);
    await customer(deps, 'u1');
    const before = await request(deps, 'u1');
    advance(2);
    const during = await request(deps, 'u1');
    expect((await preview(deps, 'u1', (await shoppingQuote(deps, before.id)).id)).discountInr).toBe(0);
    const q = await shoppingQuote(deps, during.id);
    await enable(deps, { enabled: false });
    expect((await preview(deps, 'u1', q.id)).discountInr).toBe(0);
    await enable(deps);
    expect((await preview(deps, 'u1', q.id)).discountInr).toBeGreaterThan(0);
    advance(6);
    expect((await preview(deps, 'u1', (await shoppingQuote(deps, (await request(deps, 'u1')).id)).id)).discountInr).toBe(0);
  });

  it('halves only the handling fee on the shipment that carries the request’s items', async () => {
    const { deps, advance } = testDeps('2026-12-28T09:00:00.000Z');
    await enable(deps);
    const u = await customer(deps, 'u1');
    await addShippingAddress(deps, 'u1');
    const address = (await deps.repos.addresses.listAllByOwner('u1')).find((a) => a.type === 'SHIPPING')!;
    const sr = await request(deps, 'u1');
    advance(20);
    const quoteFor = async (shoppingRequestId?: string) => {
      const received = await receivePackage(deps, { lockerId: u.lockerId!, noPhotosReason: 'test fixture', productName: 'Saree', weightGrams: 900, condition: 'GOOD' }, ADMIN);
      const item = await adminUpdateItem(deps, received.id, { expectedVersion: received.version, shippingEligibility: 'ALLOWED' }, ADMIN);
      if (shoppingRequestId) await deps.repos.items.save({ ...(await deps.repos.items.getOrThrow(item.id)), shoppingRequestId });
      const { shipment } = (await requestConsolidation(deps, 'u1', { itemIds: [item.id], addressId: address.id, acknowledgeWarnings: true }, actor('u1'))) as { shipment: { id: string } };
      const s = await deps.repos.shipments.getOrThrow(shipment.id);
      await adminUpdateShipment(deps, s.id, { expectedVersion: s.version, status: 'PREPARING' }, ADMIN);
      const q = await createQuotation(deps, { subjectType: 'SHIPMENT', subjectId: shipment.id, pricing: { internationalShippingInr: 300_000, applyShippingHandlingFee: true, applyPackagingFee: true } }, ADMIN);
      await sendQuotation(deps, q.id, ADMIN);
      return deps.repos.quotations.getOrThrow(q.id);
    };
    const q = await quoteFor(sr.id);
    const handling = q.lines.find((l) => l.code === 'HANDLING')!.amount;
    expect(handling).toBe(30_000);
    expect(await preview(deps, 'u1', q.id)).toMatchObject({ discountInr: handling / 2, applied: { offerId: NEW_YEAR_HANDLING_OFFER_ID } });
    // Something the customer bought themselves does not count.
    expect((await preview(deps, 'u1', (await quoteFor()).id)).discountInr).toBe(0);
  });
});

describe('New Year offer e-mail', () => {
  it('goes once to customers who agreed to offers, and never to the others', async () => {
    const { deps, email } = testDeps('2026-12-26T09:00:00.000Z');
    await enable(deps);
    await subscriber(deps, 'yes');
    await subscriber(deps, 'no', false);
    const before = email.outbox.length;
    expect(await sendNewYearOffer(deps, {}, ADMIN)).toMatchObject({ dryRun: true, count: 1, notAgreed: 1, alreadySent: 0, blocker: undefined });
    expect(email.outbox).toHaveLength(before);

    expect(await sendNewYearOffer(deps, { dryRun: false }, ADMIN)).toMatchObject({ sent: 1, failed: 0, remaining: 0 });
    expect(await sendNewYearOffer(deps, { dryRun: false }, ADMIN)).toMatchObject({ sent: 0 });
    const sent = email.outbox.slice(before);
    expect(sent.map((m) => m.to)).toEqual(['yes@example.com']);
    expect(sent[0]!.subject).toBe('Happy New Year! Free personal shopping until 31 December');
    for (const part of [sent[0]!.text, sent[0]!.html!.replaceAll('&amp;', '&')]) {
      expect(part).toContain(marketingUnsubscribeUrl(deps.settings.appUrl, 'yes'));
      expect(part).toContain(`ROOTSLOCKER GLOBAL PRIVATE LIMITED · ${ADDRESS}`);
      expect(part).toContain('/personal-shopper/request/');
    }
    expect((await deps.repos.notifications.listByOwner('yes')).items.some((n) => n.event === 'NEW_YEAR_OFFER' && n.body.includes('free personal shopping'))).toBe(true);
    expect(await newYearOverview(deps)).toMatchObject({ sentCount: 1, customers: [{ userId: 'yes', status: 'SENT', unsubscribed: false }] });
  });

  it('goes to everyone when asked, but never to a customer who switched offers off', async () => {
    const { deps, email } = testDeps('2026-12-26T09:00:00.000Z');
    await enable(deps);
    await subscriber(deps, 'yes');
    await subscriber(deps, 'never-chose', false);
    await subscriber(deps, 'link');
    await subscriber(deps, 'link-while-off', false);
    await subscriber(deps, 'settings');
    await subscriber(deps, 'before-we-recorded-it');
    const noEmail = await subscriber(deps, 'no-email', false);
    await deps.repos.users.save({ ...noEmail, notificationPreferences: { ...noEmail.notificationPreferences, email: false } });
    for (const u of ['link', 'link-while-off']) await unsubscribeFromMarketing(deps, { u, t: new URL(marketingUnsubscribeUrl(deps.settings.appUrl, u)).searchParams.get('t') });
    for (const u of ['settings', 'before-we-recorded-it']) await updateProfile(deps, u, { notificationPreferences: { marketing: false } }, actor(u));
    // As it was for a customer who switched offers off before the profile kept the date: only the audit log knows.
    await deps.repos.users.save({ ...(await deps.repos.users.getOrThrow('before-we-recorded-it')), marketingOptOutAt: undefined });

    expect(await sendNewYearOffer(deps, {}, ADMIN)).toMatchObject({ count: 1, notAgreed: 1, optedOut: 4 });
    expect(await sendNewYearOffer(deps, { everyone: true }, ADMIN)).toMatchObject({ dryRun: true, count: 2 });
    const before = email.outbox.length;
    expect(await sendNewYearOffer(deps, { dryRun: false, everyone: true }, ADMIN)).toMatchObject({ sent: 2 });
    expect(email.outbox.slice(before).map((m) => m.to).sort()).toEqual(['never-chose@example.com', 'yes@example.com']);

    // Switching offers on again includes them again.
    await updateProfile(deps, 'settings', { notificationPreferences: { marketing: true } }, actor('settings'));
    expect(await sendNewYearOffer(deps, {}, ADMIN)).toMatchObject({ count: 1, customers: [{ userId: 'settings' }] });
  });

  it('has news and offers off for a new registration until the customer ticks the box', async () => {
    const { deps } = testDeps('2026-12-26T09:00:00.000Z');
    await enable(deps);
    const fresh = await customer(deps, 'new');
    expect(fresh.notificationPreferences.marketing).toBe(false);
    expect(fresh.marketingOptOutAt).toBeUndefined();
    // Sign-up saves the answer: ticked, or left unticked (a no, which "send to everyone" respects).
    await customer(deps, 'ticked');
    await customer(deps, 'unticked');
    await updateProfile(deps, 'ticked', { notificationPreferences: { marketing: true } }, actor('ticked'));
    const no = await updateProfile(deps, 'unticked', { notificationPreferences: { marketing: false } }, actor('unticked'));
    expect(no.marketingOptOutAt).toBe('2026-12-26T09:00:00.000Z');
    expect(await sendNewYearOffer(deps, {}, ADMIN)).toMatchObject({ count: 1, customers: [{ userId: 'ticked' }] });
    expect(((await sendNewYearOffer(deps, { everyone: true }, ADMIN)).customers ?? []).map((c: { userId: string }) => c.userId).sort()).toEqual(['new', 'ticked']);
  });

  it('can be tried again when the e-mail could not be handed over', async () => {
    const { deps, email } = testDeps('2026-12-26T09:00:00.000Z');
    await enable(deps);
    await subscriber(deps, 'u1');
    const send = email.send.bind(email);
    email.send = async () => { throw new Error('SES down'); };
    expect(await sendNewYearOffer(deps, { dryRun: false }, ADMIN)).toMatchObject({ sent: 0, failed: 1 });
    email.send = send;
    expect(await sendNewYearOffer(deps, { dryRun: false }, ADMIN)).toMatchObject({ sent: 1, failed: 0 });
  });

  it('refuses while switched off, before it starts, after it ends, and without a postal address', async () => {
    const { deps, advance } = testDeps('2026-12-24T09:00:00.000Z');
    await subscriber(deps, 'u1');
    const send = () => sendNewYearOffer(deps, { dryRun: false }, ADMIN);
    await expect(send()).rejects.toThrow(/Switch the New Year offer on/);
    await enable(deps);
    await expect(send()).rejects.toThrow(/not started/);
    advance(1);
    const config = await deps.repos.config.get();
    await updateConfig(deps, { expectedVersion: config.version, business: { ...config.business, registeredAddress: 'ADDRESS TO BE CONFIGURED' } }, ADMIN);
    await expect(send()).rejects.toThrow(/registered address/);
    await enable(deps);
    advance(10);
    await expect(send()).rejects.toThrow(/has ended/);
  });

  it('sends a test to the staff member only', async () => {
    const { deps, email } = testDeps('2026-12-26T09:00:00.000Z');
    await subscriber(deps, 'u1');
    const before = email.outbox.length;
    expect(await testNewYearOffer(deps, ADMIN)).toEqual({ sentTo: 'admin@test' });
    expect(email.outbox.slice(before)).toMatchObject([{ to: 'admin@test', subject: expect.stringMatching(/^\[Test\]/) }]);
    expect(await sendNewYearOffer(deps, {}, ADMIN)).toMatchObject({ count: 1, alreadySent: 0 });
  });

  it('unsubscribes with the signed link only, and leaves other emails on', async () => {
    const { deps } = testDeps('2026-12-26T09:00:00.000Z');
    await enable(deps);
    await subscriber(deps, 'u1');
    await subscriber(deps, 'u2');
    const t = new URL(marketingUnsubscribeUrl(deps.settings.appUrl, 'u1')).searchParams.get('t');
    await expect(unsubscribeFromMarketing(deps, { u: 'u2', t })).rejects.toThrow(/not valid/);
    expect(await unsubscribeFromMarketing(deps, { u: 'u1', t })).toEqual({ ok: true });
    expect((await deps.repos.users.get('u1'))!.notificationPreferences).toMatchObject({ marketing: false, email: true });
    expect(await sendNewYearOffer(deps, {}, ADMIN)).toMatchObject({ count: 1, customers: [{ userId: 'u2' }] });
  });
});
