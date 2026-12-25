import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import {
  WELCOME_CODE_PREFIX,
  WELCOME_OFFER_ID,
  describeOfferBenefit,
  dueWelcomeStep,
  personalCode,
  welcomeOfferSettings,
  welcomeStage,
  type Offer,
  type PersonalOfferCode,
  type UserProfile,
  type WelcomeCampaign,
  type WelcomeOfferSettings,
} from '@rootslocker/shared';
import { z } from 'zod';
import { badRequest } from '../lib/errors';
import { logger } from '../lib/logger';
import { serverSecret } from '../lib/server-secret';
import { parse } from '../lib/validation';
import { audit } from '../services/audit';
import type { AdminActor, Deps } from '../services/context';
import { welcomeOfferEmail } from '../services/emails';
import { notify } from '../services/notifications';

/**
 * Welcome offer (see docs/benefits.md#welcome-offer). A customer who signed up but has not placed any request or order
 * gets a personal single-use code for their first order, in a short series of reminders. The daily job picks up new
 * customers; staff start the series for customers who signed up earlier. The series stops as soon as the customer
 * places a request or order, uses the code, or asks for no more.
 */

const DAY = 86_400_000;
const IST_OFFSET = 330 * 60_000;
/** Most existing customers started in one call (each one is e-mailed straight away). */
const EXISTING_BATCH = 100;

/** The end (23:59:59.999 IST) of the day in India `days` after `from`: offers end at the end of a day in India. */
export function welcomeExpiry(from: Date, days: number): string {
  const t = from.getTime() + days * DAY + IST_OFFSET;
  return new Date(Math.floor(t / DAY) * DAY + DAY - 1 - IST_OFFSET).toISOString();
}

/** "14 January 2027", in India. */
const dateInIndia = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });

/** "25% off RootsLocker fees (up to ₹500)" / "₹300 off RootsLocker fees". */
export function welcomeOfferText(s: Pick<WelcomeOfferSettings, 'benefit' | 'eligibleLineCodes'>): string {
  const fees = s.eligibleLineCodes.every((c) => ['SERVICE_FEE', 'HANDLING', 'PACKAGING', 'STORAGE'].includes(c));
  const what = fees ? 'RootsLocker fees' : 'your order';
  const b = describeOfferBenefit(s.benefit);
  return b.replace(/ off/, ` off ${what}`);
}

// ---- Opt-out links ------------------------------------------------------------------------------------------------

const optOutToken = (userId: string) => createHmac('sha256', serverSecret()).update(`welcome-opt-out:${userId}`).digest('base64url').slice(0, 32);

export function welcomeOptOutUrl(appUrl: string, userId: string): string {
  return `${appUrl.replace(/\/+$/, '')}/offers/stop/?u=${encodeURIComponent(userId)}&t=${optOutToken(userId)}`;
}

const optOutInput = z.object({ u: z.string().trim().min(1).max(100), t: z.string().trim().min(1).max(100) });

/** The customer followed "Stop welcome offer emails". No sign-in needed: the link is signed. Their code keeps working. */
export async function optOutOfWelcome(deps: Deps, body: unknown) {
  const { u, t } = parse(optOutInput, body);
  const expected = Buffer.from(optOutToken(u));
  const given = Buffer.from(t);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw badRequest('This link is not valid. Sign in and change your email settings in your profile instead.');
  const now = deps.clock.now().toISOString();
  const existing = await deps.repos.welcomeCampaigns.get(u);
  if (existing?.status === 'OPTED_OUT') return { ok: true };
  if (existing) await deps.repos.welcomeCampaigns.save({ ...existing, status: 'OPTED_OUT', stoppedAt: now }, now);
  else {
    // Not started yet: remember the choice, so the series never starts for them.
    const user = await deps.repos.users.get(u);
    if (!user) return { ok: true };
    await deps.repos.welcomeCampaigns.create({ id: u, userId: u, status: 'OPTED_OUT', source: 'SIGNUP', anchorAt: user.createdAt, sent: [], stoppedAt: now, createdAt: now, updatedAt: now, version: 1 });
  }
  await audit(deps, { type: 'CUSTOMER', id: u }, 'welcome_offer.opted_out', { type: 'CUSTOMER', id: u, userId: u });
  return { ok: true };
}

// ---- The offer ----------------------------------------------------------------------------------------------------

/** The platform-run offer the welcome codes belong to, kept in step with the settings. */
export async function syncWelcomeOffer(deps: Deps, s: WelcomeOfferSettings): Promise<Offer> {
  const existing = await deps.repos.offers.get(WELCOME_OFFER_ID);
  const fields = { benefit: s.benefit, eligibleLineCodes: s.eligibleLineCodes, description: `Welcome offer: ${welcomeOfferText(s)} on your first order` };
  if (existing && JSON.stringify([existing.benefit, existing.eligibleLineCodes, existing.description]) === JSON.stringify([fields.benefit, fields.eligibleLineCodes, fields.description])) return existing;
  const now = deps.clock.now().toISOString();
  const offer: Offer = existing
    ? { ...existing, ...fields }
    : {
        id: WELCOME_OFFER_ID, name: 'Welcome offer', ...fields, automatic: false, status: 'ACTIVE', orderTypes: [], destinations: [],
        perCustomerLimit: 1, firstOrderOnly: true, personalCodes: true, returnOnRefund: false, system: 'WELCOME',
        usage: { reserved: 0, redeemed: 0, reservedDiscountInr: 0, redeemedDiscountInr: 0 }, createdBy: 'system', createdAt: now, updatedAt: now, version: 1,
      };
  try {
    return existing ? await deps.repos.offers.save(offer, now) : await deps.repos.offers.create(offer);
  } catch (err) {
    if ((err as Error).name !== 'VersionConflictError') throw err;
    return (await deps.repos.offers.get(WELCOME_OFFER_ID))!;
  }
}

/** A new single-use code that only `userId` can use, until `expiresAt`. */
async function issueCode(deps: Deps, userId: string, expiresAt: string): Promise<PersonalOfferCode> {
  const now = deps.clock.now().toISOString();
  for (let i = 0; i < 20; i++) {
    const code: PersonalOfferCode = {
      code: personalCode(WELCOME_CODE_PREFIX, (n) => randomInt(n)), offerId: WELCOME_OFFER_ID, status: 'AVAILABLE', batchId: `welcome-${userId}`,
      assignedTo: userId, expiresAt, createdAt: now, version: 1,
    };
    try {
      await deps.repos.offers.createPersonalCode(code);
      return code;
    } catch (err) {
      if ((err as Error).name !== 'VersionConflictError') throw err;
    }
  }
  throw new Error('Could not create a unique welcome code');
}

// ---- Who gets it --------------------------------------------------------------------------------------------------

/** The customer has placed a shopping request, shipping request, gift order or Shop order (in any state). */
export async function hasStarted(deps: Deps, userId: string): Promise<boolean> {
  const r = deps.repos;
  const pages = await Promise.all([r.shoppingRequests, r.shipments, r.giftOrders, r.orders].map((repo) => repo.listByOwner(userId, { limit: 1 })));
  return pages.some((p) => p.items.length > 0);
}

/** Why this customer can't be sent the welcome offer (undefined when they can), apart from having started. */
function notReachable(u: UserProfile, s: WelcomeOfferSettings): string | undefined {
  if (u.status !== 'ACTIVE') return 'suspended';
  if (!u.email || !u.notificationPreferences?.email) return 'email off';
  if (s.audience === 'MARKETING_OPT_IN' && !u.notificationPreferences.marketing) return 'no marketing consent';
  return undefined;
}

/** Every active customer who signed up between `from` and `to` (ISO), oldest first. */
export async function activeCustomers(deps: Deps, range: { from?: string; to?: string } = {}): Promise<UserProfile[]> {
  const out: UserProfile[] = [];
  let cursor: string | undefined;
  do {
    const page = await deps.repos.users.listByStatus('ACTIVE', { ...range, limit: 500, cursor, descending: false });
    out.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return out;
}

// ---- Sending ------------------------------------------------------------------------------------------------------

const firstName = (name: string) => name.trim().split(/\s+/)[0] || 'there';

/** The click-to-chat text staff can send on WhatsApp (pre-filled in the wa.me link). */
export function welcomeWhatsAppText(p: { name: string; code: string; offer: string; expiresOn: string; appUrl: string }) {
  return `Hi ${firstName(p.name)}, welcome to RootsLocker! As a welcome gift, here is ${p.offer} on your first order with code ${p.code} (valid until ${p.expiresOn}). Tell us what you want from India, or ask us to shop for you, and we will take care of the rest: ${p.appUrl.replace(/\/+$/, '')}/account/`;
}

/** wa.me link for a phone number with its country code ("+91 98765 43210" → "https://wa.me/919876543210?text=…"). */
export function whatsAppLink(phone: string | undefined, text: string): string | undefined {
  if (!phone?.trim().startsWith('+')) return undefined;
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 8 ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}` : undefined;
}

/** Sends reminder `step` of a series (making the code with the first one) and records it. */
async function sendStep(deps: Deps, c: WelcomeCampaign, user: UserProfile, step: number, s: WelcomeOfferSettings): Promise<WelcomeCampaign> {
  const now = deps.clock.now();
  let { code, expiresAt } = c;
  if (!code) {
    expiresAt = welcomeExpiry(now, s.validDays);
    code = (await issueCode(deps, user.userId, expiresAt)).code;
  }
  const appUrl = deps.settings.appUrl;
  const offer = welcomeOfferText(s);
  const expiresOn = dateInIndia(expiresAt!);
  const stage = welcomeStage(step, c.sent.filter((x) => !x.skipped).length, s.nudgeDays.length);
  const n = await notify(deps, user.userId, 'WELCOME_OFFER', { code, offer, expires: expiresOn }, '/account/', {
    email: (to) => welcomeOfferEmail({ appUrl, to, name: user.fullName, code: code!, offer, expiresOn, stage, lockerId: user.lockerId, optOutUrl: welcomeOptOutUrl(appUrl, user.userId) }),
  });
  const at = now.toISOString();
  // Earlier reminders that were missed are recorded as skipped, so they are never sent late.
  const skipped = s.nudgeDays.map((_, i) => i).filter((i) => i < step && !c.sent.some((x) => x.step === i)).map((i) => ({ step: i, at, channels: [], skipped: true }));
  const sent = [...c.sent, ...skipped, { step, at, channels: n?.channels ?? [] }];
  const done = step >= s.nudgeDays.length - 1;
  return deps.repos.welcomeCampaigns.save({ ...c, code, expiresAt, sent, ...(done ? { status: 'COMPLETED' as const, stoppedAt: at } : {}) }, at);
}

/** Why an active series should stop now (undefined to carry on). */
async function stopReason(deps: Deps, c: WelcomeCampaign, user: UserProfile | undefined, now: Date): Promise<WelcomeCampaign['status'] | undefined> {
  if (!user || user.status !== 'ACTIVE') return 'OPTED_OUT';
  if (await hasStarted(deps, c.userId)) return 'STARTED';
  if (c.code) {
    const pc = await deps.repos.offers.getPersonalCode(c.code);
    if (pc && pc.status !== 'AVAILABLE') return 'STARTED';
  }
  if (c.expiresAt && now.toISOString() > c.expiresAt) return 'EXPIRED';
  return undefined;
}

/**
 * Daily job: starts the series for customers who signed up in the last few days and have not ordered, then sends each
 * active series its reminder when one is due. Does nothing while the welcome offer is switched off.
 */
export async function runWelcomeOffers(deps: Deps) {
  const config = await deps.repos.config.get();
  const s = welcomeOfferSettings(config);
  const result = { enabled: s.enabled, started: 0, sent: 0, stopped: 0, failed: 0 };
  if (!s.enabled || !s.nudgeDays.length) return result;
  await syncWelcomeOffer(deps, s);
  const now = deps.clock.now();
  const nowIso = now.toISOString();

  // New sign-ups: due for their first reminder, and not past the last one (older customers are started by staff).
  const first = s.nudgeDays[0]!;
  const last = s.nudgeDays[s.nudgeDays.length - 1]!;
  const recent = await activeCustomers(deps, { from: new Date(now.getTime() - (last + 1) * DAY).toISOString(), to: new Date(now.getTime() - first * DAY).toISOString() });
  for (const u of recent) {
    try {
      if (notReachable(u, s) || (await deps.repos.welcomeCampaigns.get(u.userId)) || (await hasStarted(deps, u.userId))) continue;
      await deps.repos.welcomeCampaigns.create({ id: u.userId, userId: u.userId, status: 'ACTIVE', source: 'SIGNUP', anchorAt: u.createdAt, sent: [], createdAt: nowIso, updatedAt: nowIso, version: 1 });
      result.started++;
    } catch (err) {
      if ((err as Error).name === 'VersionConflictError') continue;
      result.failed++;
      logger.error('welcome offer not started', { userId: u.userId, err });
    }
  }

  for (const c of await deps.repos.welcomeCampaigns.listAllByStatus('ACTIVE')) {
    try {
      const user = await deps.repos.users.get(c.userId);
      const stop = await stopReason(deps, c, user, now);
      if (stop) {
        await deps.repos.welcomeCampaigns.save({ ...c, status: stop, stoppedAt: nowIso }, nowIso);
        result.stopped++;
        continue;
      }
      const step = dueWelcomeStep(c, s.nudgeDays, now);
      if (step === undefined || notReachable(user!, s)) continue;
      await sendStep(deps, c, user!, step, s);
      result.sent++;
    } catch (err) {
      result.failed++;
      logger.error('welcome offer reminder failed', { userId: c.userId, err });
    }
  }
  return result;
}

// ---- Staff --------------------------------------------------------------------------------------------------------

/** Customers who signed up before the automatic series would reach them and have not ordered, with no series yet. */
async function existingCandidates(deps: Deps, s: WelcomeOfferSettings): Promise<UserProfile[]> {
  const now = deps.clock.now();
  const before = new Date(now.getTime() - (s.nudgeDays[0] ?? 0) * DAY).toISOString();
  const out: UserProfile[] = [];
  for (const u of await activeCustomers(deps, { to: before })) {
    if (notReachable(u, s)) continue;
    if (await deps.repos.welcomeCampaigns.get(u.userId)) continue;
    if (await hasStarted(deps, u.userId)) continue;
    out.push(u);
  }
  return out;
}

export const startExistingInput = z.object({ dryRun: z.boolean().default(true) });

/**
 * Starts the series for customers who signed up earlier and have not ordered: the first reminder (with the code) goes
 * straight away, the rest at the same gaps as for new customers. `dryRun` (the default) only counts them.
 */
export async function startWelcomeForExisting(deps: Deps, body: unknown, actor: AdminActor) {
  const { dryRun } = parse(startExistingInput, body ?? {});
  const s = welcomeOfferSettings(await deps.repos.config.get());
  const candidates = await existingCandidates(deps, s);
  const preview = candidates.slice(0, 200).map((u) => ({ userId: u.userId, name: u.fullName, email: u.email, signedUpAt: u.createdAt }));
  if (dryRun) return { dryRun: true, count: candidates.length, customers: preview };
  if (!s.enabled) throw badRequest('Switch the welcome offer on first (Welcome offer settings), then send it.');
  if (!s.nudgeDays.length) throw badRequest('Add at least one reminder day first.');
  await syncWelcomeOffer(deps, s);
  const now = deps.clock.now();
  const nowIso = now.toISOString();
  const anchorAt = new Date(now.getTime() - s.nudgeDays[0]! * DAY).toISOString();
  let started = 0;
  let failed = 0;
  for (const u of candidates.slice(0, EXISTING_BATCH)) {
    try {
      const c = await deps.repos.welcomeCampaigns.create({ id: u.userId, userId: u.userId, status: 'ACTIVE', source: 'EXISTING', anchorAt, sent: [], createdAt: nowIso, updatedAt: nowIso, version: 1 });
      await sendStep(deps, c, u, 0, s);
      started++;
    } catch (err) {
      if ((err as Error).name === 'VersionConflictError') continue;
      failed++;
      logger.error('welcome offer for existing customer failed', { userId: u.userId, err });
    }
  }
  await audit(deps, actor, 'welcome_offer.started_existing', { type: 'OFFER', id: WELCOME_OFFER_ID }, undefined, { started, failed });
  return { dryRun: false, started, failed, remaining: Math.max(0, candidates.length - EXISTING_BATCH) };
}

/** Admin → Offers & codes → Welcome offer: the offer's results and every series, with a WhatsApp link for each customer. */
export async function welcomeOverview(deps: Deps) {
  const config = await deps.repos.config.get();
  const s = welcomeOfferSettings(config);
  const offer = await deps.repos.offers.get(WELCOME_OFFER_ID);
  const campaigns = (await Promise.all(['ACTIVE', 'STARTED', 'OPTED_OUT', 'COMPLETED', 'EXPIRED'].map((st) => deps.repos.welcomeCampaigns.listAllByStatus(st as WelcomeCampaign['status'])))).flat();
  const counts = Object.fromEntries(['ACTIVE', 'STARTED', 'OPTED_OUT', 'COMPLETED', 'EXPIRED'].map((st) => [st, campaigns.filter((c) => c.status === st).length]));
  const codes = offer ? await deps.repos.offers.listPersonalCodes(WELCOME_OFFER_ID) : [];
  const byCode = new Map(codes.map((c) => [c.code, c]));
  const offerText = welcomeOfferText(s);
  const appUrl = deps.settings.appUrl;
  const rows = await Promise.all(
    campaigns
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 300)
      .map(async (c) => {
        const u = await deps.repos.users.get(c.userId);
        const lastSent = [...c.sent].reverse().find((x) => !x.skipped);
        const code = c.code ? byCode.get(c.code) : undefined;
        const whatsapp = u && c.code && c.expiresAt && c.status !== 'OPTED_OUT' && code?.status === 'AVAILABLE'
          ? whatsAppLink(u.phone, welcomeWhatsAppText({ name: u.fullName, code: c.code, offer: offerText, expiresOn: dateInIndia(c.expiresAt), appUrl }))
          : undefined;
        return {
          userId: c.userId, name: u?.fullName, email: u?.email, phone: u?.phone, status: c.status, source: c.source, code: c.code, codeStatus: code?.status,
          expiresAt: c.expiresAt, remindersSent: c.sent.filter((x) => !x.skipped).length, lastSentAt: lastSent?.at, lastChannels: lastSent?.channels, whatsappUrl: whatsapp,
        };
      }),
  );
  return {
    settings: s,
    offerText,
    usage: offer?.usage,
    codes: { issued: codes.length, used: codes.filter((c) => c.status === 'REDEEMED').length, awaitingPayment: codes.filter((c) => c.status === 'RESERVED').length },
    counts,
    campaigns: rows,
  };
}
