import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { PromoCampaign, UserProfile } from '@rootslocker/shared';
import { AppError, badRequest, conflict, forbidden } from '../lib/errors';
import { newId } from '../lib/ids';
import { logger } from '../lib/logger';
import { parse, requiredText } from '../lib/validation';
import { toWhatsAppNumber } from '../integrations/whatsapp';
import { audit } from './audit';
import { SYSTEM_ACTOR, type Actor, type Deps } from './context';
import { render } from './notification-templates';

/**
 * WhatsApp promotions.
 *
 * Only customers who ticked BOTH "WhatsApp" and "offers and promotions" (and have a valid phone
 * number and an active account) are ever messaged. Each promotion uses a MARKETING template
 * approved in Meta Business Manager; this module sends it, records who it reached, and honours
 * STOP replies (inbound webhook) by switching the customer's marketing preference off.
 */

/** Recipients per send call. A send runs inside one API request (≤ 28 s), so larger audiences are sent in batches. */
export const SEND_BATCH_SIZE = 200;
const CONCURRENCY = 5;
/** A SENDING claim older than this is treated as a crashed send and may be retaken. */
const STALE_SENDING_MS = 2 * 60_000;
const STOP_WORDS = new Set([
  'STOP',
  'UNSUBSCRIBE',
  'STOP PROMOTIONS',
  'STOP ALL',
  'OPT OUT',
  'OPTOUT',
  'CANCEL',
]);

const campaignInput = z.object({
  name: requiredText(120),
  templateName: z
    .string()
    .trim()
    .regex(/^[a-z0-9_]{1,512}$/, 'Template names use lowercase letters, digits and underscores'),
  languageCode: z
    .string()
    .trim()
    .regex(/^[a-z]{2}(_[A-Z]{2})?$/, 'Use a language code such as en or en_GB')
    .default('en'),
  params: z.array(z.string().trim().min(1).max(1024)).max(10).default([]),
  countries: z.array(z.string().trim().toUpperCase().length(2)).max(250).default([]),
});

function eligible(u: UserProfile, countries: string[]) {
  const p = u.notificationPreferences;
  return (
    u.status === 'ACTIVE' &&
    p.whatsapp &&
    p.marketing &&
    !!toWhatsAppNumber(u.phone) &&
    (countries.length === 0 || countries.includes(u.country))
  );
}

async function allUsers(deps: Deps) {
  const out: UserProfile[] = [];
  let cursor: string | undefined;
  do {
    const page = await deps.repos.users.listAll({ limit: 100, cursor });
    out.push(...page.items);
    cursor = page.nextCursor;
  } while (cursor);
  return out;
}

/** Customers a promotion with these filters would reach. */
export async function previewAudience(deps: Deps, countries: string[] = []) {
  const wanted = countries.map((c) => c.toUpperCase());
  const users = await allUsers(deps);
  const reached = users.filter((u) => eligible(u, wanted));
  return { audience: reached.length, optedOutOrIneligible: users.length - reached.length };
}

export async function createCampaign(deps: Deps, input: unknown, actor: Actor) {
  const data = parse(campaignInput, input);
  const now = deps.clock.now().toISOString();
  const campaign: PromoCampaign = {
    id: newId(),
    ...data,
    status: 'DRAFT',
    createdBy: actor.email ?? actor.id,
    delivered: [],
    failed: [],
    createdAt: now,
    updatedAt: now,
    version: 1,
  };
  await deps.repos.promoCampaigns.create(campaign);
  await audit(
    deps,
    actor,
    'PROMO_CAMPAIGN_CREATED',
    { type: 'PROMO_CAMPAIGN', id: campaign.id },
    undefined,
    { name: campaign.name, templateName: campaign.templateName },
  );
  return campaign;
}

export const listCampaigns = (deps: Deps) =>
  deps.repos.promoCampaigns.listAll({ limit: 100, descending: true });

export async function getCampaign(deps: Deps, id: string) {
  const c = await deps.repos.promoCampaigns.getOrThrow(id, 'Campaign');
  return { campaign: c, ...(await previewAudience(deps, c.countries)) };
}

/**
 * Sends the campaign to the next batch of eligible customers who have not been tried yet.
 * Safe to call again: customers already delivered or rejected are skipped, so a campaign larger than one
 * batch is finished by calling it repeatedly (status PARTIAL until nobody is left).
 */
export async function sendCampaign(deps: Deps, id: string, actor: Actor) {
  if (!deps.whatsapp)
    throw new AppError(
      503,
      'WHATSAPP_NOT_CONFIGURED',
      'WhatsApp is not configured for this environment',
    );
  const sender = deps.whatsapp;
  const stored = await deps.repos.promoCampaigns.getOrThrow(id, 'Campaign');
  const nowMs = deps.clock.now().getTime();
  if (
    stored.status === 'SENDING' &&
    stored.sendingSince &&
    nowMs - Date.parse(stored.sendingSince) < STALE_SENDING_MS
  )
    throw conflict('This campaign is already being sent');
  if (stored.status === 'SENT') throw conflict('This campaign has already been sent to everyone');

  // Claim with an optimistic-locked write so two admins cannot send the same batch twice.
  let campaign: PromoCampaign;
  try {
    campaign = await deps.repos.promoCampaigns.save(
      { ...stored, status: 'SENDING', sendingSince: deps.clock.now().toISOString() },
      deps.clock.now().toISOString(),
    );
  } catch (err) {
    if ((err as Error).name === 'VersionConflictError')
      throw conflict('This campaign is already being sent');
    throw err;
  }

  const done = new Set([...campaign.delivered, ...campaign.failed.map((f) => f.userId)]);
  const pending = (await allUsers(deps)).filter(
    (u) => eligible(u, campaign.countries) && !done.has(u.userId),
  );
  const batch = pending.slice(0, SEND_BATCH_SIZE);
  const delivered = [...campaign.delivered];
  const failed = [...campaign.failed];

  let next = 0;
  const worker = async () => {
    while (next < batch.length) {
      const user = batch[next++]!;
      const firstName = user.fullName.trim().split(/\s+/)[0] ?? '';
      try {
        await sender.sendTemplate({
          to: toWhatsAppNumber(user.phone)!,
          templateName: campaign.templateName,
          languageCode: campaign.languageCode,
          parameters: campaign.params.map((p) => render(p, { name: firstName })),
        });
        delivered.push(user.userId);
      } catch (err) {
        failed.push({ userId: user.userId, reason: (err as Error).message.slice(0, 200) });
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, batch.length) }, worker));
  } finally {
    // Always record what was sent, even if something above threw, so a retry never double-sends.
    const remaining = pending.length - batch.length;
    const saved = await deps.repos.promoCampaigns.save(
      {
        ...campaign,
        delivered,
        failed,
        status: remaining > 0 ? 'PARTIAL' : 'SENT',
        sendingSince: undefined,
        lastSentAt: deps.clock.now().toISOString(),
      },
      deps.clock.now().toISOString(),
    );
    await audit(deps, actor, 'PROMO_CAMPAIGN_SENT', { type: 'PROMO_CAMPAIGN', id }, undefined, {
      attempted: batch.length,
      delivered: delivered.length - campaign.delivered.length,
      remaining,
    });
    campaign = saved;
  }
  return { campaign, attempted: batch.length, remaining: pending.length - batch.length };
}

/** Meta's webhook subscription handshake: echo the challenge when our verify token matches. */
export async function verifyWebhook(deps: Deps, query: Record<string, string | undefined>) {
  const secrets = await deps.whatsapp?.webhookSecrets();
  if (!secrets?.verifyToken)
    throw new AppError(503, 'WHATSAPP_NOT_CONFIGURED', 'WhatsApp webhook is not configured');
  const given = Buffer.from(query['hub.verify_token'] ?? '');
  const expected = Buffer.from(secrets.verifyToken);
  if (
    query['hub.mode'] !== 'subscribe' ||
    given.length !== expected.length ||
    !timingSafeEqual(given, expected)
  )
    throw forbidden('Verification failed');
  const challenge = query['hub.challenge'] ?? '';
  // Meta's challenge is an integer; returning it as a JSON number makes the response body exactly the challenge.
  if (!/^\d{1,18}$/.test(challenge)) throw badRequest('Invalid challenge');
  return Number(challenge);
}

interface InboundPayload {
  entry?: Array<{
    changes?: Array<{
      value?: { messages?: Array<{ from?: string; type?: string; text?: { body?: string } }> };
    }>;
  }>;
}

/**
 * Inbound messages from customers. A STOP-style reply switches that customer's marketing preference off
 * (immediately, and permanently until they tick it again). Everything else is ignored.
 */
export async function handleWebhook(
  deps: Deps,
  headers: Record<string, string | undefined>,
  rawBody: string | undefined,
) {
  const secrets = await deps.whatsapp?.webhookSecrets();
  if (!secrets?.appSecret)
    throw new AppError(503, 'WHATSAPP_NOT_CONFIGURED', 'WhatsApp webhook is not configured');
  const sig = headers['x-hub-signature-256']?.replace(/^sha256=/, '');
  const expected = createHmac('sha256', secrets.appSecret)
    .update(rawBody ?? '')
    .digest('hex');
  if (
    !sig ||
    sig.length !== expected.length ||
    !timingSafeEqual(Buffer.from(sig), Buffer.from(expected))
  )
    throw forbidden('Invalid signature');

  let payload: InboundPayload;
  try {
    payload = JSON.parse(rawBody ?? '{}') as InboundPayload;
  } catch {
    throw badRequest('Malformed JSON body');
  }
  const stops = new Set<string>();
  for (const entry of payload.entry ?? [])
    for (const change of entry.changes ?? [])
      for (const m of change.value?.messages ?? []) {
        const text =
          m.type === 'text'
            ? (m.text?.body ?? '')
                .trim()
                .toUpperCase()
                .replace(/[.!]+$/, '')
            : '';
        if (m.from && STOP_WORDS.has(text)) stops.add(m.from);
      }
  let optedOut = 0;
  if (stops.size) {
    // No phone index exists: a STOP is rare, so one pass over customers is acceptable (revisit with a lookup item at scale).
    for (const u of await allUsers(deps)) {
      const n = toWhatsAppNumber(u.phone);
      if (!n || !stops.has(n) || !u.notificationPreferences.marketing) continue;
      await deps.repos.users.save(
        { ...u, notificationPreferences: { ...u.notificationPreferences, marketing: false } },
        deps.clock.now().toISOString(),
      );
      await audit(deps, SYSTEM_ACTOR, 'MARKETING_OPT_OUT_WHATSAPP', {
        type: 'USER',
        id: u.userId,
        userId: u.userId,
      });
      optedOut++;
    }
    logger.info('whatsapp opt-outs processed', { optedOut });
  }
  return { received: true, optedOut };
}
