import { describe, expect, it } from 'vitest';
import { WELCOME_OFFER_ID, dueWelcomeStep, welcomeOfferSettings, type WelcomeOfferSettings } from '@rootslocker/shared';
import { optOutOfWelcome, previewOffer, runWelcomeOffers, startWelcomeForExisting, welcomeOverview } from '../benefits';
import { welcomeExpiry, welcomeOfferText, welcomeOptOutUrl, whatsAppLink } from '../benefits/welcome';
import { updateConfig } from '../services/config';
import { approveQuotation, createQuotation, sendQuotation } from '../services/quotations';
import { adminUpdateRequest, createShoppingRequest } from '../services/shopping';
import type { Deps } from '../services/context';
import { ADMIN, customer, testDeps } from './helpers';

const actor = (id: string) => ({ type: 'CUSTOMER' as const, id });
const codeIn = (text: string) => /WELCOME-[A-Z0-9]{8}/.exec(text)?.[0];

async function enable(deps: Deps, patch: Partial<WelcomeOfferSettings> = {}) {
  const config = await deps.repos.config.get();
  await updateConfig(deps, { expectedVersion: config.version, welcomeOffer: { ...welcomeOfferSettings(config), enabled: true, ...patch } }, ADMIN);
}

const fees = (amount = 100_000) => ({ userId: '', orderType: 'PERSONAL_SHOPPING' as const, lines: [{ code: 'SERVICE_FEE' as const, amount }] });

describe('welcome offer: pure rules', () => {
  it('sends the latest due reminder only, never an earlier one after a later one', () => {
    const anchorAt = '2026-12-01T00:00:00.000Z';
    const at = (d: number) => new Date(Date.parse(anchorAt) + d * 86_400_000);
    expect(dueWelcomeStep({ anchorAt, sent: [] }, [2, 7, 14], at(1))).toBeUndefined();
    expect(dueWelcomeStep({ anchorAt, sent: [] }, [2, 7, 14], at(2))).toBe(0);
    expect(dueWelcomeStep({ anchorAt, sent: [] }, [2, 7, 14], at(9))).toBe(1);
    expect(dueWelcomeStep({ anchorAt, sent: [{ step: 0, at: '', channels: [] }] }, [2, 7, 14], at(5))).toBeUndefined();
    expect(dueWelcomeStep({ anchorAt, sent: [{ step: 2, at: '', channels: [] }] }, [2, 7, 14], at(20))).toBeUndefined();
  });

  it('ends a code at the end of a day in India', () => {
    // 09:00 UTC on 1 Dec = 14:30 IST; 30 days later ends at 23:59:59.999 IST on 31 Dec = 18:29:59.999 UTC.
    expect(welcomeExpiry(new Date('2026-12-01T09:00:00.000Z'), 30)).toBe('2026-12-31T18:29:59.999Z');
  });

  it('describes the offer and builds WhatsApp links only for numbers with a country code', () => {
    expect(welcomeOfferText(welcomeOfferSettings({}))).toBe('25% off RootsLocker fees (up to ₹500)');
    expect(welcomeOfferText({ benefit: { type: 'FIXED', amountInr: 30_000 }, eligibleLineCodes: ['SERVICE_FEE', 'PRODUCT'] })).toBe('₹300 off your order');
    expect(whatsAppLink('+91 98765 43210', 'Hi there')).toBe('https://wa.me/919876543210?text=Hi%20there');
    expect(whatsAppLink('98765 43210', 'Hi')).toBeUndefined();
  });
});

describe('welcome offer series', () => {
  it('does nothing while switched off', async () => {
    const { deps, email, advance } = testDeps('2026-12-01T09:00:00.000Z');
    await customer(deps, 'u1', 'IN', 'INR');
    advance(3);
    expect(await runWelcomeOffers(deps)).toMatchObject({ enabled: false, sent: 0 });
    expect(email.outbox.filter((m) => m.subject.includes('welcome'))).toHaveLength(0);
  });

  it('sends a personal code on day 2, reminders on days 7 and 14, then stops', async () => {
    const { deps, email, advance } = testDeps('2026-12-01T09:00:00.000Z');
    await enable(deps);
    await customer(deps, 'u1', 'IN', 'INR');
    advance(1);
    expect(await runWelcomeOffers(deps)).toMatchObject({ started: 0, sent: 0 });

    advance(1);
    expect(await runWelcomeOffers(deps)).toMatchObject({ started: 1, sent: 1, failed: 0 });
    const first = email.outbox.at(-1)!;
    expect(first.to).toBe('u1@example.com');
    expect(first.subject).toBe('A welcome gift for your first order: 25% off RootsLocker fees (up to ₹500)');
    const code = codeIn(first.text)!;
    expect(code).toBeDefined();
    expect(first.text).toContain('Valid until 2 January 2027');
    expect(first.text).toContain(welcomeOptOutUrl(deps.settings.appUrl, 'u1'));
    expect(first.replyTo).toBeTruthy();
    expect(await deps.repos.offers.getPersonalCode(code)).toMatchObject({ offerId: WELCOME_OFFER_ID, assignedTo: 'u1', status: 'AVAILABLE', expiresAt: '2027-01-02T18:29:59.999Z' });
    // The customer also sees it in the app.
    expect((await deps.repos.notifications.listByOwner('u1')).items.some((n) => n.event === 'WELCOME_OFFER' && n.body.includes(code))).toBe(true);

    advance(1);
    expect(await runWelcomeOffers(deps)).toMatchObject({ sent: 0 });
    advance(4);
    expect(await runWelcomeOffers(deps)).toMatchObject({ sent: 1 });
    expect(email.outbox.at(-1)!.subject).toContain('Your welcome code is waiting');
    expect(codeIn(email.outbox.at(-1)!.text)).toBe(code);
    advance(7);
    expect(await runWelcomeOffers(deps)).toMatchObject({ sent: 1 });
    expect(email.outbox.at(-1)!.subject).toBe('Last reminder: your welcome code expires on 2 January 2027');
    expect(await deps.repos.welcomeCampaigns.get('u1')).toMatchObject({ status: 'COMPLETED' });
    advance(7);
    expect(await runWelcomeOffers(deps)).toMatchObject({ sent: 0 });
  });

  it('skips customers who already placed a request, and stops once a customer places one', async () => {
    const { deps, email, advance } = testDeps('2026-12-01T09:00:00.000Z');
    await enable(deps);
    await customer(deps, 'u1', 'IN', 'INR');
    await customer(deps, 'u2', 'IN', 'INR');
    await createShoppingRequest(deps, 'u2', { items: [{ productName: 'Saree', quantity: 1 }] }, actor('u2'));
    advance(2);
    expect(await runWelcomeOffers(deps)).toMatchObject({ started: 1, sent: 1 });
    expect(email.outbox.filter((m) => m.to === 'u2@example.com' && m.subject.includes('welcome'))).toHaveLength(0);

    await createShoppingRequest(deps, 'u1', { items: [{ productName: 'Spices', quantity: 1 }] }, actor('u1'));
    advance(5);
    expect(await runWelcomeOffers(deps)).toMatchObject({ sent: 0, stopped: 1 });
    expect(await deps.repos.welcomeCampaigns.get('u1')).toMatchObject({ status: 'STARTED' });
  });

  it('respects the marketing-consent audience and e-mail preferences', async () => {
    const { deps, advance } = testDeps('2026-12-01T09:00:00.000Z');
    await enable(deps, { audience: 'MARKETING_OPT_IN' });
    // News and offers are on for a new customer: u1 switched them off.
    const u1 = await customer(deps, 'u1', 'IN', 'INR');
    await customer(deps, 'u2', 'IN', 'INR');
    await deps.repos.users.save({ ...u1, notificationPreferences: { ...u1.notificationPreferences, marketing: false } });
    advance(2);
    expect(await runWelcomeOffers(deps)).toMatchObject({ started: 1, sent: 1 });
    expect(await deps.repos.welcomeCampaigns.get('u1')).toBeUndefined();
    expect(await deps.repos.welcomeCampaigns.get('u2')).toMatchObject({ status: 'ACTIVE' });
  });

  it('lets a customer opt out with the signed link, and refuses a forged one', async () => {
    const { deps, email, advance } = testDeps('2026-12-01T09:00:00.000Z');
    await enable(deps);
    await customer(deps, 'u1', 'IN', 'INR');
    await customer(deps, 'u2', 'IN', 'INR');
    advance(2);
    await runWelcomeOffers(deps);
    const url = new URL(welcomeOptOutUrl(deps.settings.appUrl, 'u1'));
    await expect(optOutOfWelcome(deps, { u: 'u2', t: url.searchParams.get('t') })).rejects.toThrow(/not valid/);
    expect(await optOutOfWelcome(deps, { u: 'u1', t: url.searchParams.get('t') })).toEqual({ ok: true });
    expect(await deps.repos.welcomeCampaigns.get('u1')).toMatchObject({ status: 'OPTED_OUT' });
    const before = email.outbox.length;
    advance(5);
    await runWelcomeOffers(deps);
    expect(email.outbox.slice(before).map((m) => m.to)).toEqual(['u2@example.com']);
  });
});

describe('welcome codes at checkout', () => {
  async function withCode() {
    const t = testDeps('2026-12-01T09:00:00.000Z');
    await enable(t.deps);
    await customer(t.deps, 'u1', 'IN', 'INR');
    await customer(t.deps, 'u2', 'IN', 'INR');
    t.advance(2);
    await runWelcomeOffers(t.deps);
    const code = codeIn(t.email.outbox.find((m) => m.to === 'u1@example.com' && m.subject.startsWith('A welcome gift'))!.text)!;
    return { ...t, code };
  }

  it('works only for the customer it was sent to, and only until it expires', async () => {
    const { deps, code, advance } = await withCode();
    expect(await previewOffer(deps, { ...fees(), userId: 'u1' }, code)).toMatchObject({ discountInr: 25_000, applied: { offerId: WELCOME_OFFER_ID, code }, codeStatus: { ok: true } });
    expect(await previewOffer(deps, { ...fees(), userId: 'u2' }, code)).toMatchObject({ discountInr: 0, codeStatus: { ok: false, reason: 'NOT_YOURS' } });
    advance(32);
    expect(await previewOffer(deps, { ...fees(), userId: 'u1' }, code)).toMatchObject({ discountInr: 0, codeStatus: { ok: false, reason: 'CODE_EXPIRED' } });
  });

  it('takes the discount off an approved quotation and holds the code for that order', async () => {
    const { deps, code } = await withCode();
    const sr = await createShoppingRequest(deps, 'u1', { items: [{ productName: 'Saree', quantity: 1 }] }, actor('u1'));
    await adminUpdateRequest(deps, sr.id, { expectedVersion: 1, status: 'REVIEWING' }, ADMIN);
    const q = await createQuotation(deps, { subjectType: 'SHOPPING_REQUEST', subjectId: sr.id, pricing: { productValueInr: 850_000, applyServiceFee: true } }, ADMIN);
    await sendQuotation(deps, q.id, ADMIN);
    const sent = await deps.repos.quotations.getOrThrow(q.id);
    const { order } = await approveQuotation(deps, 'u1', q.id, { confirm: true, acceptTerms: true, expectedTotal: sent.totalDisplay, expectedCurrency: 'INR', offerCode: code }, actor('u1'));
    expect(order.offer).toMatchObject({ offerId: WELCOME_OFFER_ID, code, label: `Offer ${code}`, personalCode: true, status: 'RESERVED' });
    expect(order.offer!.discountInr).toBeGreaterThan(0);
    expect(await deps.repos.offers.getPersonalCode(code)).toMatchObject({ status: 'RESERVED', userId: 'u1' });
  });
});

describe('welcome offer for existing customers', () => {
  it('counts first, refuses while switched off, then sends the first reminder straight away', async () => {
    const { deps, email, advance } = testDeps('2026-10-01T09:00:00.000Z');
    await customer(deps, 'old1', 'IN', 'INR');
    await customer(deps, 'old2', 'GB', 'GBP');
    await customer(deps, 'buyer', 'IN', 'INR');
    await createShoppingRequest(deps, 'buyer', { items: [{ productName: 'Tea', quantity: 1 }] }, actor('buyer'));
    advance(60);

    expect(await startWelcomeForExisting(deps, {}, ADMIN)).toMatchObject({ dryRun: true, count: 2 });
    await expect(startWelcomeForExisting(deps, { dryRun: false }, ADMIN)).rejects.toThrow(/Switch the welcome offer on/);

    await enable(deps);
    expect(await startWelcomeForExisting(deps, { dryRun: false }, ADMIN)).toMatchObject({ started: 2, failed: 0, remaining: 0 });
    expect(email.outbox.filter((m) => m.subject.startsWith('A welcome gift')).map((m) => m.to).sort()).toEqual(['old1@example.com', 'old2@example.com']);
    expect(await startWelcomeForExisting(deps, {}, ADMIN)).toMatchObject({ count: 0 });

    // The next reminder follows at the usual gap (day 7 − day 2 = 5 days later).
    advance(4);
    expect(await runWelcomeOffers(deps)).toMatchObject({ sent: 0 });
    advance(1);
    expect(await runWelcomeOffers(deps)).toMatchObject({ sent: 2 });

    const overview = await welcomeOverview(deps);
    expect(overview.counts).toMatchObject({ ACTIVE: 2 });
    expect(overview.codes).toMatchObject({ issued: 2, used: 0 });
    expect(overview.campaigns[0]).toMatchObject({ source: 'EXISTING', remindersSent: 2, codeStatus: 'AVAILABLE' });
  });
});
