import { createHash, createHmac } from 'node:crypto';
import { z } from 'zod';
import {
  OTHER_CATEGORY,
  matchKnownProduct,
  SHIP_STATUSES,
  evaluateShipCheck,
  getCountry,
  isNotShippable,
  normalizeHsCode,
  noticesFor,
  type HsClassification,
  type ItemShipCheck,
  type ShipCategory,
  type ShipCheckLogEntry,
  type ShipCheckResult,
  type ShipDestination,
  type ShipNotice,
  type ShipRule,
  type ShipSource,
  SUPPORTED_DESTINATION_CODES,
} from '@rootslocker/shared';
import { ClassifierUnavailableError } from '../integrations/hs-classifier';
import { AppError, badRequest } from '../lib/errors';
import { newId } from '../lib/ids';
import { countryCode, parse, requiredText, text } from '../lib/validation';
import type { AdminActor, Deps } from './context';
import { serverSecret } from '../lib/server-secret';

/**
 * "Can I ship this?" — classify a product (HS code + our category), then check India export,
 * destination import (with EU inheritance) and carrier rules. Results are always computed here
 * from the current rules, never taken from a client.
 */
export type ShipCheckChannel = ShipCheckLogEntry['channel'];

/** Who is asking, for rate limiting: a hashed IP and/or a customer id (both are limited). */
export type RateSubject = { kind: 'ip'; ip?: string } | { kind: 'customer'; userId: string };

const LIMITS = {
  // SHIP_CHECK_IP_LIMIT raises the per-IP limit for E2E runs, where every check comes from one IP.
  ip: { max: Number(process.env.SHIP_CHECK_IP_LIMIT) || 20, windowSeconds: 600 },
  customer: { max: 100, windowSeconds: 3600 },
};

export interface ShipData {
  rules: ShipRule[];
  categories: ShipCategory[];
  destinations: ShipDestination[];
  euMembers: string[];
  notices: ShipNotice[];
  sources: ShipSource[];
}

/** Everything the checker needs, read fresh each time so admin edits apply immediately. */
export async function loadShipData(deps: Deps): Promise<ShipData> {
  const r = deps.repos;
  const [rules, categories, destinations, euMembers, notices, sources] = await Promise.all([
    r.shipRules.all(), r.shipCategories.all(), r.shipDestinations.all(), r.shipMeta.getEuMembers(), r.shipNotices.all(), r.shipSources.all(),
  ]);
  return { rules, categories, destinations, euMembers: euMembers ?? [], notices, sources };
}

export const countryName = (code: string) => getCountry(code)?.name ?? code;

/**
 * The countries a customer can choose on every checker surface: exactly the countries we ship to (the one shared
 * destination list, as on the calculator and the footer), by name, sorted. The rules data may know more countries or
 * the "EU" group; that never widens this list. A served country with no rule yet simply comes out as "we need to check this".
 */
export function countryOptions(_data?: unknown) {
  return [...new Set(SUPPORTED_DESTINATION_CODES.map((c) => c.toUpperCase()))].filter((c) => c !== 'IN').map((code) => ({ code, name: countryName(code) })).sort((a, b) => a.name.localeCompare(b.name));
}
const supportedOptions = (_supported?: readonly string[]) => countryOptions();

function assertDestination(_data: ShipData, destination: string) {
  if (!SUPPORTED_DESTINATION_CODES.includes(destination)) throw badRequest('We don’t check this destination yet');
}

/** Notices as customers see them (no internal notes). */
export const publicNotices = (data: ShipData, destination: string) =>
  noticesFor(data.notices, destination, data.euMembers).map(({ country, severity, text: body, sourceUrl }) => ({ country, severity, text: body, sourceUrl }));

/** For the anonymous log: no e-mail addresses, phone or order numbers, or URL query strings. */
export function anonymiseProductText(s: string): string {
  return s
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/g, '[email]')
    .replace(/(https?:\/\/[^\s?#]+)[?#]\S*/gi, '$1')
    .replace(/\+?\d[\d\s-]{7,}\d/g, '[number]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

export function splitQuery(query: string): { url?: string; text: string } {
  const url = /https?:\/\/\S+/i.exec(query)?.[0];
  return { url, text: (url ? query.replace(url, ' ') : query).replace(/\s+/g, ' ').trim() };
}

/** Cache key: normalised product text + the category list (a changed list means a fresh classification). */
const cacheKey = (productText: string, categories: readonly ShipCategory[]) =>
  createHash('sha256').update(productText.toLowerCase().replace(/\s+/g, ' ').trim()).update('\u0000').update(categories.map((c) => `${c.id}:${c.name}`).sort().join('|')).digest('hex');

export async function rateLimit(deps: Deps, subjects: RateSubject[]) {
  for (const who of subjects) {
    const { max, windowSeconds } = LIMITS[who.kind];
    // IPs are only stored as a keyed hash in a counter that expires within a day.
    const key = who.kind === 'customer'
      ? `user:${who.userId}`
      : `ip:${createHmac('sha256', serverSecret()).update(who.ip ?? 'unknown').digest('hex').slice(0, 32)}`;
    const count = await deps.repos.shipCheckCounters.hit(`RATE#${key}`, windowSeconds, deps.clock.now());
    if (count > max) throw new AppError(429, 'RATE_LIMITED', 'Too many checks in a short time. Please wait a few minutes, or ask us on WhatsApp.');
  }
}

export async function logSearch(deps: Deps, e: Omit<ShipCheckLogEntry, 'id' | 'at'>) {
  try {
    await deps.repos.shipCheckLog.add({ ...e, productText: anonymiseProductText(e.productText), id: newId(), at: deps.clock.now().toISOString() });
  } catch {
    // Logging must never break a customer's check.
  }
}

/** Classification with the 30-day cache and the daily cap (cache hits are free). */
export async function classifyText(deps: Deps, productText: string, destination: string, categories: readonly ShipCategory[]): Promise<{ classification: HsClassification; cached: boolean }> {
  // Products we know by name are classified the same way every time, on every surface, without asking the AI.
  const known = matchKnownProduct(productText);
  if (known) return { classification: { ...known, category: categories.some((c) => c.id === known.category) ? known.category : OTHER_CATEGORY }, cached: false };
  const now = deps.clock.now();
  const key = cacheKey(productText, categories);
  const hit = await deps.repos.hsCache.get(key, now);
  if (hit) return { classification: hit.classification, cached: true };
  const config = await deps.repos.config.get();
  // Attempts (not only successes) count towards the cap: failed calls can cost money too.
  const used = await deps.repos.shipCheckCounters.hit('CAP', 86_400, now);
  if (used > config.shipCheck.dailyClassificationLimit) throw new ClassifierUnavailableError('DAILY_LIMIT');
  const classification = await deps.hsClassifier.classify({ productText, destination, categories: categories.map(({ id, name }) => ({ id, name })) });
  await deps.repos.hsCache.put(key, { classification, classifier: deps.hsClassifier.name }, now);
  return { classification, cached: false };
}

/**
 * THE check: classify a product's text (known names first, then the cached AI classifier) and evaluate it against the
 * rules for a destination. The public checker, the shopping list, shopping requests, expected packages and the
 * "Can this ship to…?" buttons all call this, so one product to one country gets one verdict everywhere.
 */
export async function checkProductText(deps: Deps, ship: ShipData, p: { productText: string; destination: string; quantity?: number; categoryOverride?: string }) {
  const { classification, cached } = await classifyText(deps, p.productText, p.destination, ship.categories);
  const result = evaluate(ship, { hsCode: classification.hsCode, classifierCategory: classification.category, categoryOverride: p.categoryOverride, confidence: classification.confidence, destination: p.destination, quantity: p.quantity });
  return { classification, cached, result };
}

export function evaluate(data: ShipData, p: { hsCode?: string; classifierCategory?: string; categoryOverride?: string; confidence: HsClassification['confidence']; destination: string; quantity?: number }): ShipCheckResult {
  return evaluateShipCheck({ ...p, rules: data.rules, categories: data.categories, euMembers: data.euMembers });
}

export const categoryNames = (data: ShipData, ids: readonly string[]) => ids.map((id) => data.categories.find((c) => c.id === id)?.name ?? id);

/** Product text from what was typed and, for a shop link, the page title and description. */
export async function productTextFor(deps: Deps, query: string) {
  const config = await deps.repos.config.get();
  const { url, text: typed } = splitQuery(query);
  const page = url ? await deps.productPages.read(url, config.shipCheck.storeDomains) : null;
  return {
    url, typed, page,
    productText: [page?.title, page?.description, typed].filter(Boolean).join('\n').slice(0, 1200),
    label: (page?.title ?? typed).slice(0, 200),
    readable: !!page || typed.length >= 3,
  };
}

export const QUANTITY_MESSAGE = 'Enter a whole number, 1 or more';
/** Absent, or a whole number from 1 to 10,000. Anything else (0, negative, 1.5, "2", null) is a 400 with path "quantity". */
const quantity = z.number({ error: QUANTITY_MESSAGE }).int(QUANTITY_MESSAGE).min(1, QUANTITY_MESSAGE).max(10_000, 'The quantity can be at most 10,000').optional();

/**
 * Checks only the quantity, so a route can reject bad input before it spends anything (the captcha check, the per-customer
 * destination lookup, the AI call). The full input is validated again by the service.
 */
export function validateQuantity(input: unknown) {
  parse(z.object({ quantity }), { quantity: (input as { quantity?: unknown } | null | undefined)?.quantity });
}
export const classifyInput = z.object({ query: requiredText(600), destination: countryCode, quantity });
export const checkInput = z.object({
  hsCode: z.string().trim().max(12).optional(),
  /** A category the customer chose from our list. */
  category: z.string().trim().max(60).optional(),
  destination: countryCode,
  quantity,
  productLabel: text(300).optional(),
  // A client may only lower confidence; a customer-chosen alternative counts as "medium".
  confidence: z.enum(['medium', 'low']).default('medium'),
});

export type ClassifyOutcome =
  | {
      status: 'OK'; productLabel: string; source: 'TEXT' | 'URL'; classification: HsClassification; categoryNames: string[];
      result: ShipCheckResult; notices: ReturnType<typeof publicNotices>;
    }
  | { status: 'NEED_PRODUCT_NAME'; notices: ReturnType<typeof publicNotices> }
  | { status: 'UNAVAILABLE'; reason: ClassifierUnavailableError['reason']; notices: ReturnType<typeof publicNotices> };

/** Step 1 (+ steps 2 and 3 for the top suggestion): product text or URL → category and result. */
export async function classifyProduct(deps: Deps, input: unknown, who: RateSubject[], channel: ShipCheckChannel = 'PUBLIC'): Promise<ClassifyOutcome> {
  const data = parse(classifyInput, input);
  const ship = await loadShipData(deps);
  assertDestination(ship, data.destination);
  await rateLimit(deps, who);
  const notices = publicNotices(ship, data.destination);

  const p = await productTextFor(deps, data.query);
  const base = { channel, destination: data.destination, source: p.page ? 'URL' : 'TEXT', storeDomain: p.page?.domain } as const;
  if (!p.productText || !p.readable) {
    await logSearch(deps, { ...base, productText: p.url ?? p.typed, outcome: 'NEED_PRODUCT_NAME' });
    return { status: 'NEED_PRODUCT_NAME', notices };
  }
  try {
    const { classification, cached, result } = await checkProductText(deps, ship, { productText: p.productText, destination: data.destination, quantity: data.quantity });
    await logSearch(deps, { ...base, productText: p.label, outcome: 'RESULT', hsCode: classification.hsCode, category: result.categoryIds.join(',') || OTHER_CATEGORY, confidence: classification.confidence, status: result.status, reviewReasons: result.reviewReasons, cached });
    return { status: 'OK', productLabel: p.label, source: base.source, classification, categoryNames: categoryNames(ship, result.categoryIds), result, notices };
  } catch (err) {
    if (!(err instanceof ClassifierUnavailableError)) throw err;
    await logSearch(deps, { ...base, productText: p.label, outcome: 'UNAVAILABLE' });
    return { status: 'UNAVAILABLE', reason: err.reason, notices };
  }
}

/** Steps 2 and 3 for an alternative HS code or a category the customer picked (no AI call). */
export async function checkSelection(deps: Deps, input: unknown, channel: ShipCheckChannel = 'PUBLIC') {
  const data = parse(checkInput, input);
  const ship = await loadShipData(deps);
  assertDestination(ship, data.destination);
  const hsCode = data.hsCode ? normalizeHsCode(data.hsCode) : undefined;
  if (data.hsCode && !hsCode) throw badRequest('Enter a 6-digit HS code');
  if (data.category && !ship.categories.some((c) => c.id === data.category)) throw badRequest('Unknown category');
  if (!hsCode && !data.category) throw badRequest('Choose a category');
  const result = evaluate(ship, { hsCode, categoryOverride: data.category, confidence: data.confidence, destination: data.destination, quantity: data.quantity });
  await logSearch(deps, { channel, destination: data.destination, source: 'TEXT', productText: data.productLabel ?? '', outcome: 'ALTERNATIVE_CHOSEN', hsCode, category: result.categoryIds.join(','), status: result.status, reviewReasons: result.reviewReasons });
  return { result, categoryNames: categoryNames(ship, result.categoryIds), notices: publicNotices(ship, data.destination) };
}

/** Admin preview: what customers would get, plus the internal notes of the matching rules (not logged). */
export async function previewCheck(deps: Deps, input: unknown) {
  const data = parse(checkInput.extend({ confidence: z.enum(['high', 'medium', 'low']).default('high') }), input);
  const ship = await loadShipData(deps);
  const hsCode = data.hsCode ? normalizeHsCode(data.hsCode) : undefined;
  const result = evaluate(ship, { hsCode, categoryOverride: data.category, confidence: data.confidence, destination: data.destination, quantity: data.quantity });
  const notes = Object.fromEntries(result.ruleRefs.map((ref) => [ref.id, ship.rules.find((r) => r.id === ref.id)?.internalNotes ?? '']));
  return { result, categoryNames: categoryNames(ship, result.categoryIds), notices: noticesFor(ship.notices, data.destination, ship.euMembers), internalNotes: notes };
}

/**
 * Every rule, category, EU member and active notice as customers may see them (no internal notes, no reviewer names),
 * for the build-time snapshot behind the "Can I send X to Y?" pages (frontend/scripts/snapshot-ship-check.mjs).
 * Unverified rules are included so the build can tell which topics must wait for verification.
 */
export async function publicRules(deps: Deps) {
  const [ship, config] = await Promise.all([loadShipData(deps), deps.repos.config.get()]);
  return {
    rules: ship.rules.map(({ id, version, ruleType, country, category, status, customerExplanation, sourceUrl, maxQuantity, verified, lastVerifiedDate }) => ({
      id, version, ruleType, country, category, status, customerExplanation, sourceUrl, maxQuantity, verified, lastVerifiedDate,
    })),
    categories: ship.categories.map(({ id, name, hsPrefixes }) => ({ id, name, hsPrefixes })),
    euMembers: ship.euMembers,
    notices: ship.notices.filter((n) => n.active).map(({ id, country, severity, text: body, sourceUrl, verified, active }) => ({ id, country, severity, text: body, sourceUrl, verified, active })),
    whatsappNumber: config.shipCheck.whatsappNumber,
  };
}

/** Destinations, categories and the WhatsApp number for the public page and shopping list. */
export async function publicOptions(deps: Deps) {
  const [ship, config] = await Promise.all([loadShipData(deps), deps.repos.config.get()]);
  return {
    countries: supportedOptions(SUPPORTED_DESTINATION_CODES),
    categories: ship.categories.map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    whatsappNumber: config.shipCheck.whatsappNumber,
  };
}

/** What customers ask about most, and which ❓ categories need rules next. */
export async function searchLogSummary(deps: Deps, days = 30) {
  const now = deps.clock.now();
  const from = new Date(now.getTime() - Math.min(Math.max(days, 1), 365) * 86_400_000).toISOString();
  const entries = await deps.repos.shipCheckLog.since(from);
  const results = entries.filter((e) => e.hsCode || e.category);

  const group = (items: ShipCheckLogEntry[], keyOf: (e: ShipCheckLogEntry) => string | undefined) => {
    const map = new Map<string, ShipCheckLogEntry[]>();
    for (const e of items) {
      const k = keyOf(e);
      if (k) map.set(k, [...(map.get(k) ?? []), e]);
    }
    return [...map.entries()].sort((a, b) => b[1].length - a[1].length);
  };
  const byStatus: Record<string, number> = {};
  for (const e of results) if (e.status) byStatus[e.status] = (byStatus[e.status] ?? 0) + 1;
  const latest = (list: ShipCheckLogEntry[]) => list[0]!; // entries are newest first

  return {
    days,
    total: entries.length,
    byStatus,
    unavailable: entries.filter((e) => e.outcome === 'UNAVAILABLE').length,
    needProductName: entries.filter((e) => e.outcome === 'NEED_PRODUCT_NAME').length,
    topProducts: group(results, (e) => e.productText.toLowerCase() || undefined).slice(0, 25).map(([, list]) => ({
      product: latest(list).productText, count: list.length, hsCode: latest(list).hsCode, category: latest(list).category, status: latest(list).status,
    })),
    /** Categories (with destination) most often ending in ❓ — the rules to add or verify next. */
    topReviewCategories: group(results.filter((e) => e.status === 'needs_review'), (e) => `${e.category || OTHER_CATEGORY}|${e.destination}`).slice(0, 25).map(([key, list]) => ({
      category: key.split('|')[0]!, destination: key.split('|')[1]!, count: list.length, example: latest(list).productText,
      reasons: [...new Set(list.flatMap((e) => e.reviewReasons ?? []))],
    })),
    recent: entries.slice(0, 50),
  };
}

export const channelOf = (context?: string): ShipCheckChannel =>
  context === 'package' ? 'EXPECTED_PACKAGE' : context === 'shopping' ? 'SHOPPING_REQUEST' : context === 'list' ? 'SHOPPING_LIST' : 'PUBLIC';

/**
 * The customer's destination: the one saved on their profile. When none is saved, `suggested`
 * is their default address (or profile) country if we cover it, for the one-time question.
 */
export async function customerDestination(deps: Deps, userId: string): Promise<{ destination?: string; suggested?: string }> {
  const [profile, addresses] = await Promise.all([deps.repos.users.get(userId), deps.repos.addresses.listAllByOwner(userId)]);
  const covered = countryOptions().map((c) => c.code);
  const saved = profile?.destinationCountry && covered.includes(profile.destinationCountry) ? profile.destinationCountry : undefined;
  const fallback = ((addresses.find((a) => a.isDefault) ?? addresses[0])?.country ?? profile?.country)?.toUpperCase();
  return { destination: saved, suggested: saved ?? (fallback && covered.includes(fallback) ? fallback : undefined) };
}

// ---------------------------------------------------------------------------------------------
// Summary checks on shopping-request items and expected packages
// ---------------------------------------------------------------------------------------------

/** A category the customer picked in a form. The status is recomputed here, never trusted. */
export const providedCheckInput = z.object({
  hsCode: z.string().trim().max(12).optional(),
  /** The classifier's category. */
  category: z.string().trim().max(60).optional(),
  /** A category the customer chose instead. */
  categoryOverride: z.string().trim().max(60).optional(),
  confidence: z.enum(['high', 'medium', 'low']),
});

/** The saved summary check for one item, or undefined when it could not be checked. */
export async function checkItem(
  deps: Deps,
  p: { productText: string; destination: string; quantity?: number; channel: ShipCheckChannel; provided?: z.infer<typeof providedCheckInput>; source?: ItemShipCheck['source'] },
): Promise<ItemShipCheck | undefined> {
  const ship = await loadShipData(deps);
  let hsCode = p.provided?.hsCode ? normalizeHsCode(p.provided.hsCode) : undefined;
  let classifierCategory = p.provided?.category;
  let confidence = p.provided?.confidence ?? 'medium';
  const override = p.provided?.categoryOverride && ship.categories.some((c) => c.id === p.provided!.categoryOverride) ? p.provided.categoryOverride : undefined;
  if (!p.provided) {
    try {
      const out = await classifyText(deps, p.productText, p.destination, ship.categories);
      ({ hsCode, category: classifierCategory, confidence } = out.classification);
    } catch (err) {
      if (!(err instanceof ClassifierUnavailableError)) throw err;
      await logSearch(deps, { channel: p.channel, destination: p.destination, source: 'TEXT', productText: p.productText, outcome: 'UNAVAILABLE' });
      return undefined;
    }
  }
  const result = evaluate(ship, { hsCode, classifierCategory, categoryOverride: override, confidence, destination: p.destination, quantity: p.quantity });
  if (!p.provided) await logSearch(deps, { channel: p.channel, destination: p.destination, source: 'TEXT', productText: p.productText, outcome: 'RESULT', hsCode, category: result.categoryIds.join(','), confidence, status: result.status, reviewReasons: result.reviewReasons });
  const category = result.categoryIds[0] ?? OTHER_CATEGORY;
  return {
    hsCode, category, categoryName: categoryNames(ship, result.categoryIds).join(' / ') || 'Other', confidence, destination: p.destination,
    status: result.status, checkedAt: deps.clock.now().toISOString(), source: p.source ?? (p.provided ? 'CUSTOMER' : 'AUTO'),
  };
}

/** Runs `fn` for every entry with limited concurrency; entries still running after `budgetMs` come back undefined. */
export async function withinBudget<T, R>(entries: readonly T[], fn: (e: T) => Promise<R | undefined>, budgetMs = 8000, concurrency = 5): Promise<Array<R | undefined>> {
  const out: Array<R | undefined> = new Array(entries.length).fill(undefined);
  let next = 0;
  let expired = false;
  let handle: ReturnType<typeof setTimeout> | undefined;
  const timer = new Promise<void>((resolve) => { handle = setTimeout(resolve, budgetMs); });
  const worker = async () => {
    while (!expired && next < entries.length) {
      const i = next++;
      out[i] = await fn(entries[i]!).catch(() => undefined);
    }
  };
  await Promise.race([Promise.all(Array.from({ length: Math.min(concurrency, entries.length) }, worker)), timer]);
  expired = true;
  clearTimeout(handle);
  return [...out];
}

/** Items the checker says cannot be shipped (❌); the customer must confirm before submitting. */
export function notShippableItems(items: Array<{ productName: string; shipCheck?: ItemShipCheck }>) {
  return items.flatMap((it, index) => (it.shipCheck && isNotShippable(it.shipCheck.status) ? [{ index, productName: it.productName, ...it.shipCheck }] : []));
}

/** Reported when an item is ❌ and the customer has not confirmed they still want it. */
export function shipCheckConfirmError(flagged: ReturnType<typeof notShippableItems>) {
  return new AppError(409, 'SHIP_CHECK_CONFIRM', 'Our checker says some items cannot be shipped to your country. Please confirm you still want to send the request.',
    flagged.map((f) => ({ path: `items.${f.index}`, message: `${f.productName}: ${f.categoryName}`, shipCheck: { hsCode: f.hsCode, category: f.category, categoryName: f.categoryName, confidence: f.confidence, status: f.status } })));
}

export const reviewInput = z
  .object({ status: z.enum(['CONFIRMED', 'OVERRIDDEN']), result: z.enum(SHIP_STATUSES).optional(), note: text(500).optional(), noteForCustomer: z.boolean().optional() })
  .refine((r) => r.status === 'CONFIRMED' || (r.result && r.note), { message: 'An override needs the correct result and a note' });

/** Staff confirm the checker's result or override it with their own (with a note). */
export function reviewedCheck(check: ItemShipCheck | undefined, input: unknown, actor: AdminActor, now: string): ItemShipCheck {
  if (!check) throw badRequest('Run the check first');
  const data = parse(reviewInput, input);
  return { ...check, review: { status: data.status, result: data.status === 'CONFIRMED' ? check.status : data.result!, note: data.note, ...(data.note && data.noteForCustomer ? { noteForCustomer: true } : {}), by: actor.email ?? actor.id, at: now } };
}
