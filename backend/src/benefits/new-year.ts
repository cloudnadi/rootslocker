import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  DEFAULT_CONFIG,
  EMPTY_OFFER_USAGE,
  NEW_YEAR_HANDLING_OFFER_ID,
  NEW_YEAR_SHOPPING_OFFER_ID,
  inNewYearWindow,
  newYearOfferSettings,
  newYearWindow,
  type NewYearOfferSettings,
  type Offer,
  type PlatformConfig,
  type TransactionType,
  type UserProfile,
} from '@rootslocker/shared';
import { z } from 'zod';
import { badRequest } from '../lib/errors';
import { logger } from '../lib/logger';
import { serverSecret } from '../lib/server-secret';
import { parse } from '../lib/validation';
import { audit } from '../services/audit';
import type { AdminActor, Deps } from '../services/context';
import { newYearOfferEmail } from '../services/emails';
import { notify } from '../services/notifications';
import { activeCustomers, whatsAppLink } from './welcome';

/**
 * New Year offer (see docs/benefits.md#new-year-offer). A shopping request created during the offer gets its Personal
 * Shopper fee reduced (free by default) and, when its items ship, the handling fee reduced (half by default). No code:
 * the discount is found from the request behind the order. Staff e-mail the offer once to customers with news
 * and offers on, or to everyone who has not switched them off.
 */

/** Most customers e-mailed in one call. */
const SEND_BATCH = 100;

const site = (appUrl: string) => appUrl.replace(/\/+$/, '');

// ---- The discounts ------------------------------------------------------------------------------------------------

/** One of the two platform-run offers, kept in step with the settings. */
async function syncOffer(deps: Deps, id: string, s: NewYearOfferSettings): Promise<Offer> {
  const shopping = id === NEW_YEAR_SHOPPING_OFFER_ID;
  const percent = shopping ? s.serviceFeePercent : s.handlingPercent;
  const fields = {
    benefit: { type: 'PERCENT' as const, percent },
    description: shopping
      ? percent === 100 ? 'New Year offer: free personal shopping' : `New Year offer: ${percent}% off the personal shopping fee`
      : `New Year offer: ${percent}% off the shipping handling fee`,
  };
  const existing = await deps.repos.offers.get(id);
  if (existing && existing.description === fields.description && existing.benefit.type === 'PERCENT' && existing.benefit.percent === percent) return existing;
  const now = deps.clock.now().toISOString();
  const offer: Offer = existing
    ? { ...existing, ...fields }
    : {
        id, name: 'New Year offer', ...fields, automatic: false, status: 'ACTIVE',
        eligibleLineCodes: [shopping ? 'SERVICE_FEE' : 'HANDLING'], orderTypes: [shopping ? 'PERSONAL_SHOPPING' : 'INTERNATIONAL_SHIPPING'], destinations: [],
        // Every request made during the offer counts, so a customer can use it on several orders.
        perCustomerLimit: 1000, firstOrderOnly: false, system: 'NEW_YEAR',
        usage: { ...EMPTY_OFFER_USAGE }, createdBy: 'system', createdAt: now, updatedAt: now, version: 1,
      };
  try {
    return existing ? await deps.repos.offers.save(offer, now) : await deps.repos.offers.create(offer);
  } catch (err) {
    if ((err as Error).name !== 'VersionConflictError') throw err;
    return (await deps.repos.offers.get(id))!;
  }
}

/** The shopping requests behind an order: the request itself, or those whose items are in the shipment. */
async function requestIdsBehind(deps: Deps, ctx: { orderType: TransactionType; subjectId?: string }): Promise<string[]> {
  if (!ctx.subjectId) return [];
  if (ctx.orderType === 'PERSONAL_SHOPPING') return [ctx.subjectId];
  if (ctx.orderType !== 'INTERNATIONAL_SHIPPING') return [];
  const shipment = await deps.repos.shipments.get(ctx.subjectId);
  const items = await Promise.all((shipment?.itemIds ?? []).map((id) => deps.repos.items.get(id)));
  return [...new Set(items.flatMap((i) => (i?.shoppingRequestId ? [i.shoppingRequestId] : [])))];
}

/** The New Year discount for this checkout, when a request behind it was created during the offer. */
export async function newYearOfferFor(deps: Deps, ctx: { userId: string; orderType: TransactionType; subjectId?: string }): Promise<Offer | undefined> {
  if (!ctx.subjectId || (ctx.orderType !== 'PERSONAL_SHOPPING' && ctx.orderType !== 'INTERNATIONAL_SHIPPING')) return undefined;
  const s = newYearOfferSettings(await deps.repos.config.get());
  if (!s.enabled) return undefined;
  const requests = await Promise.all((await requestIdsBehind(deps, ctx)).map((id) => deps.repos.shoppingRequests.get(id)));
  if (!requests.some((r) => r && r.userId === ctx.userId && inNewYearWindow(s, r.createdAt))) return undefined;
  return syncOffer(deps, ctx.orderType === 'PERSONAL_SHOPPING' ? NEW_YEAR_SHOPPING_OFFER_ID : NEW_YEAR_HANDLING_OFFER_ID, s);
}

// ---- Unsubscribe links --------------------------------------------------------------------------------------------

const unsubscribeToken = (userId: string) => createHmac('sha256', serverSecret()).update(`marketing-unsubscribe:${userId}`).digest('base64url').slice(0, 32);

export const marketingUnsubscribeUrl = (appUrl: string, userId: string) =>
  `${site(appUrl)}/offers/unsubscribe/?u=${encodeURIComponent(userId)}&t=${unsubscribeToken(userId)}`;

const unsubscribeInput = z.object({ u: z.string().trim().min(1).max(100), t: z.string().trim().min(1).max(100) });

/** The customer followed "Unsubscribe" in an offer e-mail: news and offers are switched off on their profile. */
export async function unsubscribeFromMarketing(deps: Deps, body: unknown) {
  const { u, t } = parse(unsubscribeInput, body);
  const expected = Buffer.from(unsubscribeToken(u));
  const given = Buffer.from(t);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw badRequest('This link is not valid. Sign in and change your email settings in your profile instead.');
  const user = await deps.repos.users.get(u);
  if (!user || user.marketingOptOutAt) return { ok: true };
  // Recorded even when news and offers were already off: a send to every customer must leave them out from now on.
  const now = deps.clock.now().toISOString();
  await deps.repos.users.save({ ...user, notificationPreferences: { ...user.notificationPreferences, marketing: false }, marketingOptOutAt: now }, now);
  await audit(deps, { type: 'CUSTOMER', id: u }, 'marketing.unsubscribed', { type: 'CUSTOMER', id: u, userId: u });
  return { ok: true };
}

// ---- The e-mail ---------------------------------------------------------------------------------------------------

const TIME_ZONES = [['the UAE', 'Asia/Dubai'], ['the UK', 'Europe/London'], ['New York', 'America/New_York'], ['Japan', 'Asia/Tokyo']] as const;

/** "31 December 2026, 23:59 IST", and the same moment where many customers live. */
export function newYearDeadline(s: Pick<NewYearOfferSettings, 'endsOn'>): { india: string; elsewhere: string } {
  const end = new Date(`${s.endsOn}T23:59:00.000+05:30`);
  const day = (timeZone: string, year?: 'numeric') => end.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year, timeZone });
  const time = (timeZone: string) => end.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone });
  return {
    india: `${day('Asia/Kolkata', 'numeric')}, 23:59 IST`,
    elsewhere: TIME_ZONES.map(([place, tz]) => `${time(tz)} on ${day(tz)} in ${place}`).join(', '),
  };
}

/** The registered office, once it is set in Configuration: every offer e-mail must carry it. */
const postalAddress = (config: PlatformConfig) => (config.business.registeredAddress === DEFAULT_CONFIG.business.registeredAddress ? undefined : config.business.registeredAddress);

function buildEmail(deps: Deps, config: PlatformConfig, to: string, name: string, unsubscribeUrl: string) {
  const s = newYearOfferSettings(config);
  return newYearOfferEmail({ appUrl: deps.settings.appUrl, to, name, serviceFeePercent: s.serviceFeePercent, handlingPercent: s.handlingPercent, deadline: newYearDeadline(s), address: postalAddress(config), unsubscribeUrl });
}

/** Why the e-mail can't go out now (undefined when it can). */
function sendBlocker(deps: Deps, config: PlatformConfig): string | undefined {
  const s = newYearOfferSettings(config);
  if (!s.enabled) return 'Switch the New Year offer on first, then send it.';
  const now = deps.clock.now().toISOString();
  if (now > newYearWindow(s).to) return 'The New Year offer has ended, so it can no longer be sent.';
  if (now < newYearWindow(s).from) return 'The New Year offer has not started yet. Send it on or after its first day.';
  if (!postalAddress(config)) return 'Add the registered address in Configuration first: every offer email must show it.';
  return undefined;
}

const campaignOf = (s: NewYearOfferSettings) => s.endsOn.slice(0, 4);
const sendId = (campaign: string, userId: string) => `${campaign}:${userId}`;

/** The customer switched news and offers off themselves. The audit log covers changes made before the profile recorded it. */
async function optedOut(deps: Deps, u: UserProfile): Promise<boolean> {
  if (u.notificationPreferences.marketing) return false;
  if (u.marketingOptOutAt) return true;
  const marketing = (v: unknown) => (v as { notificationPreferences?: { marketing?: boolean } } | undefined)?.notificationPreferences?.marketing;
  return (await deps.repos.audit.forEntity('USER', u.userId)).some((e) => e.action === 'customer.profile.updated' && marketing(e.previousValue) === true && marketing(e.newValue) === false);
}

/** Active customers with e-mail on: those with news and offers on, those who never chose, and how many switched them off. */
async function audience(deps: Deps): Promise<{ agreed: UserProfile[]; notAgreed: UserProfile[]; optedOut: number }> {
  const reachable = (await activeCustomers(deps)).filter((u) => u.email && u.notificationPreferences?.email);
  const agreed: UserProfile[] = [];
  const notAgreed: UserProfile[] = [];
  let out = 0;
  for (const u of reachable) {
    if (u.notificationPreferences.marketing) agreed.push(u);
    else if (await optedOut(deps, u)) out++;
    else notAgreed.push(u);
  }
  return { agreed, notAgreed, optedOut: out };
}

/** E-mails one customer. False when they already have it. Throws (and forgets the attempt) when the e-mail fails. */
async function sendTo(deps: Deps, config: PlatformConfig, user: UserProfile): Promise<boolean> {
  const s = newYearOfferSettings(config);
  const campaign = campaignOf(s);
  const now = deps.clock.now().toISOString();
  const id = sendId(campaign, user.userId);
  let record;
  try {
    // Written first, so a second press (or a second person) can never send it twice.
    record = await deps.repos.newYearSends.create({ id, userId: user.userId, campaign, status: 'SENDING', createdAt: now, updatedAt: now, version: 1 });
  } catch (err) {
    if ((err as Error).name === 'VersionConflictError') return false;
    throw err;
  }
  try {
    await deps.email.send(buildEmail(deps, config, user.email, user.fullName, marketingUnsubscribeUrl(deps.settings.appUrl, user.userId)));
  } catch (err) {
    await deps.repos.newYearSends.delete(id);
    throw err;
  }
  await deps.repos.newYearSends.save({ ...record, status: 'SENT', sentAt: now }, now);
  try {
    await notify(deps, user.userId, 'NEW_YEAR_OFFER', { ...offerWords(s), ends: newYearDeadline(s).india }, '/personal-shopper/request/', { skipEmail: true });
  } catch (err) {
    logger.error('new year offer in-app notice failed', { userId: user.userId, err });
  }
  return true;
}

const offerWords = (s: NewYearOfferSettings) => ({
  shopping: s.serviceFeePercent === 100 ? 'free personal shopping' : `${s.serviceFeePercent}% off the personal shopping fee`,
  handling: `${s.handlingPercent}% off the shipping handling fee`,
});

export const newYearSendInput = z.object({
  dryRun: z.boolean().default(true),
  /** Also send to customers who have not switched news and offers on. Never to those who switched them off. */
  everyone: z.boolean().default(false),
});

/** Sends the offer to customers with news and offers on who have not had it, or to `everyone` who has not opted out. `dryRun` (the default) only lists them. */
export async function sendNewYearOffer(deps: Deps, body: unknown, actor: AdminActor) {
  const { dryRun, everyone } = parse(newYearSendInput, body ?? {});
  const config = await deps.repos.config.get();
  const s = newYearOfferSettings(config);
  const blocker = sendBlocker(deps, config);
  const { agreed, notAgreed, optedOut: optedOutCount } = await audience(deps);
  const had = new Set((await deps.repos.newYearSends.listCampaign(campaignOf(s))).map((x) => x.userId));
  const waiting = (everyone ? [...agreed, ...notAgreed] : agreed).filter((u) => !had.has(u.userId));
  if (dryRun) {
    return { dryRun: true, everyone, count: waiting.length, notAgreed: notAgreed.filter((u) => !had.has(u.userId)).length, optedOut: optedOutCount, alreadySent: had.size, blocker, customers: waiting.slice(0, 200).map((u) => ({ userId: u.userId, name: u.fullName, email: u.email })) };
  }
  if (blocker) throw badRequest(blocker);
  let sent = 0;
  let failed = 0;
  for (const u of waiting.slice(0, SEND_BATCH)) {
    try {
      if (await sendTo(deps, config, u)) sent++;
    } catch (err) {
      failed++;
      logger.error('new year offer not sent', { userId: u.userId, err });
    }
  }
  await audit(deps, actor, 'new_year_offer.sent', { type: 'OFFER', id: NEW_YEAR_SHOPPING_OFFER_ID }, undefined, { everyone, sent, failed });
  return { dryRun: false, sent, failed, remaining: Math.max(0, waiting.length - SEND_BATCH) };
}

/** Sends the e-mail to the signed-in staff member only, as a preview. Works while the offer is switched off. */
export async function testNewYearOffer(deps: Deps, actor: AdminActor) {
  if (!actor.email) throw badRequest('Your staff account has no email address.');
  const config = await deps.repos.config.get();
  const email = buildEmail(deps, config, actor.email, 'there', `${site(deps.settings.appUrl)}/offers/unsubscribe/`);
  await deps.email.send({ ...email, subject: `[Test] ${email.subject}` });
  return { sentTo: actor.email };
}

/** Admin → New Year offer: the two discounts' use and who was sent the e-mail, with a WhatsApp link for each. */
export async function newYearOverview(deps: Deps) {
  const s = newYearOfferSettings(await deps.repos.config.get());
  const [shopping, handling, sends] = await Promise.all([
    deps.repos.offers.get(NEW_YEAR_SHOPPING_OFFER_ID), deps.repos.offers.get(NEW_YEAR_HANDLING_OFFER_ID), deps.repos.newYearSends.listCampaign(campaignOf(s)),
  ]);
  const w = offerWords(s);
  const open = s.enabled && deps.clock.now().toISOString() <= newYearWindow(s).to;
  const rows = await Promise.all(
    sends.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 300).map(async (x) => {
      const u = await deps.repos.users.get(x.userId);
      const unsubscribed = !u || (await optedOut(deps, u));
      const text = `Hi ${u?.fullName.trim().split(/\s+/)[0] || 'there'}, Happy New Year from RootsLocker! Create a shopping request by ${newYearDeadline(s).india} and get ${w.shopping}, plus ${w.handling} when it ships: ${site(deps.settings.appUrl)}/personal-shopper/request/`;
      return {
        userId: x.userId, name: u?.fullName, email: u?.email, status: x.status, sentAt: x.sentAt, unsubscribed,
        whatsappUrl: open && !unsubscribed ? whatsAppLink(u!.whatsappNumber || u!.phone, text) : undefined,
      };
    }),
  );
  return { settings: s, usage: { shopping: shopping?.usage ?? EMPTY_OFFER_USAGE, handling: handling?.usage ?? EMPTY_OFFER_USAGE }, sentCount: sends.length, customers: rows };
}
