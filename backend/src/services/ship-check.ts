import { createHash, createHmac } from 'node:crypto';
import { z } from 'zod';
import {
  ANY_COUNTRY,
  HS_PREFIX_PATTERN,
  SHIP_CHECK_ORIGIN,
  SHIP_RULE_SEED,
  SHIP_RULE_STATUSES,
  SHIP_RULE_TYPES,
  evaluateShipCheck,
  normalizeHsCode,
  type HsClassification,
  type ItemShipCheck,
  type ShipCheckLogEntry,
  type ShipCheckResult,
  type ShipRule,
} from '@rootslocker/shared';
import { ClassifierUnavailableError } from '../integrations/hs-classifier';
import { AppError, badRequest } from '../lib/errors';
import { newId } from '../lib/ids';
import { countryCode, httpUrl, isoDate, parse, requiredText, text } from '../lib/validation';
import { audit } from './audit';
import type { AdminActor, Deps } from './context';

/**
 * "Can I ship this?" — classify a product (HS code), then check India export, destination
 * import and carrier rules. The verdict is always computed here, never taken from a client.
 */
export type ShipCheckChannel = ShipCheckLogEntry['channel'];

/** Who is asking, for rate limiting: a hashed IP (public) or a customer id. */
export type RateSubject = { kind: 'ip'; ip?: string } | { kind: 'customer'; userId: string };

const LIMITS = {
  ip: { max: 20, windowSeconds: 600 },
  customer: { max: 100, windowSeconds: 3600 },
};

export type ClassifyOutcome =
  | { status: 'OK'; productLabel: string; source: 'TEXT' | 'URL'; classification: HsClassification; result: ShipCheckResult }
  | { status: 'NEED_PRODUCT_NAME' }
  | { status: 'UNAVAILABLE'; reason: ClassifierUnavailableError['reason'] };

export const classifyInput = z.object({ query: requiredText(600), destination: countryCode });
export const checkInput = z.object({
  hsCode: z.string().trim().max(12),
  destination: countryCode,
  productLabel: text(300).optional(),
  // A client may only lower confidence; a customer-chosen category counts as "medium".
  confidence: z.enum(['medium', 'low']).default('medium'),
});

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

const cacheKey = (productText: string) => createHash('sha256').update(productText.toLowerCase().replace(/\s+/g, ' ').trim()).digest('hex');

async function rateLimit(deps: Deps, who: RateSubject) {
  const { max, windowSeconds } = LIMITS[who.kind];
  // IPs are only stored as a keyed hash in a counter that expires within a day.
  const key = who.kind === 'customer'
    ? `user:${who.userId}`
    : `ip:${createHmac('sha256', process.env.ORIGIN_VERIFY_SECRET ?? 'local-dev-only').update(who.ip ?? 'unknown').digest('hex').slice(0, 32)}`;
  const count = await deps.repos.shipCheckCounters.hit(`RATE#${key}`, windowSeconds, deps.clock.now());
  if (count > max) throw new AppError(429, 'RATE_LIMITED', 'Too many checks in a short time. Please wait a few minutes, or ask us on WhatsApp.');
}

async function destinationOrThrow(deps: Deps, destination: string) {
  const config = await deps.repos.config.get();
  if (!config.shipCheck.destinations.includes(destination)) throw badRequest('We do not check this destination yet');
  return config;
}

async function logSearch(deps: Deps, e: Omit<ShipCheckLogEntry, 'id' | 'at'>) {
  try {
    await deps.repos.shipCheckLog.add({ ...e, productText: anonymiseProductText(e.productText), id: newId(), at: deps.clock.now().toISOString() });
  } catch {
    // Logging must never break a customer's check.
  }
}

/** Classification with the 30-day cache and the daily cap (cache hits are free). */
export async function classifyText(deps: Deps, productText: string, destination: string, dailyLimit: number): Promise<{ classification: HsClassification; cached: boolean }> {
  const now = deps.clock.now();
  const key = cacheKey(productText);
  const hit = await deps.repos.hsCache.get(key, now);
  if (hit) return { classification: hit.classification, cached: true };
  // Attempts (not only successes) count towards the cap: failed calls can cost money too.
  const used = await deps.repos.shipCheckCounters.hit('CAP', 86_400, now);
  if (used > dailyLimit) throw new ClassifierUnavailableError('DAILY_LIMIT');
  const classification = await deps.hsClassifier.classify({ productText, destination });
  await deps.repos.hsCache.put(key, { classification, classifier: deps.hsClassifier.name }, now);
  return { classification, cached: false };
}

export async function evaluate(deps: Deps, hsCode: string, destination: string, confidence: HsClassification['confidence']) {
  return evaluateShipCheck({ hsCode, destination, confidence, rules: await deps.repos.shipRules.all() });
}

/** Step 1 (+ steps 2 and 3 for the top suggestion): product text or URL → category and result. */
export async function classifyProduct(deps: Deps, input: unknown, who: RateSubject, channel: ShipCheckChannel = 'PUBLIC'): Promise<ClassifyOutcome> {
  const data = parse(classifyInput, input);
  const config = await destinationOrThrow(deps, data.destination);
  await rateLimit(deps, who);

  const { url, text: typed } = splitQuery(data.query);
  const page = url ? await deps.productPages.read(url, config.shipCheck.storeDomains) : null;
  const productText = [page?.title, page?.description, typed].filter(Boolean).join('\n').slice(0, 1200);
  const source = page ? 'URL' : 'TEXT';
  const base = { channel, destination: data.destination, source, storeDomain: page?.domain } as const;
  if (!productText || (!page && typed.length < 3)) {
    await logSearch(deps, { ...base, productText: url ?? typed, outcome: 'NEED_PRODUCT_NAME' });
    return { status: 'NEED_PRODUCT_NAME' };
  }

  try {
    const { classification, cached } = await classifyText(deps, productText, data.destination, config.shipCheck.dailyClassificationLimit);
    const result = await evaluate(deps, classification.hsCode, data.destination, classification.confidence);
    const productLabel = (page?.title ?? typed).slice(0, 200);
    await logSearch(deps, { ...base, productText: productLabel, outcome: 'RESULT', hsCode: classification.hsCode, category: classification.description, confidence: classification.confidence, verdict: result.verdict, reviewReasons: result.reviewReasons, cached });
    return { status: 'OK', productLabel, source, classification, result };
  } catch (err) {
    if (!(err instanceof ClassifierUnavailableError)) throw err;
    await logSearch(deps, { ...base, productText: page?.title ?? typed, outcome: 'UNAVAILABLE' });
    return { status: 'UNAVAILABLE', reason: err.reason };
  }
}

/** Steps 2 and 3 for a category the customer picked (no AI call). */
export async function checkHsCode(deps: Deps, input: unknown, channel: ShipCheckChannel = 'PUBLIC') {
  const data = parse(checkInput, input);
  const hsCode = normalizeHsCode(data.hsCode);
  if (!hsCode) throw badRequest('Enter a 6-digit HS code');
  await destinationOrThrow(deps, data.destination);
  const result = await evaluate(deps, hsCode, data.destination, data.confidence);
  await logSearch(deps, { channel, destination: data.destination, source: 'TEXT', productText: data.productLabel ?? '', outcome: 'ALTERNATIVE_CHOSEN', hsCode, verdict: result.verdict, reviewReasons: result.reviewReasons });
  return { result };
}

/** Admin preview of a code against the current rules (not logged). */
export async function previewHsCode(deps: Deps, input: unknown) {
  const data = parse(checkInput.extend({ confidence: z.enum(['high', 'medium', 'low']).default('high') }), input);
  const hsCode = normalizeHsCode(data.hsCode);
  if (!hsCode) throw badRequest('Enter a 6-digit HS code');
  return { result: await evaluate(deps, hsCode, data.destination, data.confidence) };
}

// ---------------------------------------------------------------------------------------------
// Admin: rules and search log
// ---------------------------------------------------------------------------------------------

export const ruleInput = z
  .object({
    hsPrefix: z.string().trim().regex(HS_PREFIX_PATTERN, 'Use 2, 4 or 6 digits'),
    country: z.string().trim().toUpperCase().regex(/^([A-Z]{2}|\*)$/, 'Use a 2-letter country code (or * for carrier rules)'),
    ruleType: z.enum(SHIP_RULE_TYPES),
    status: z.enum(SHIP_RULE_STATUSES),
    label: requiredText(120),
    explanation: requiredText(600),
    internalNotes: text(2000).optional(),
    sourceUrl: httpUrl.optional().or(z.literal('').transform(() => undefined)),
    lastVerifiedDate: isoDate.optional().or(z.literal('').transform(() => undefined)),
    verified: z.boolean(),
  })
  .superRefine((r, ctx) => {
    if (r.ruleType === 'EXPORT' && r.country !== SHIP_CHECK_ORIGIN) ctx.addIssue({ code: 'custom', path: ['country'], message: 'Export rules are for India (IN)' });
    if (r.ruleType === 'IMPORT' && (r.country === ANY_COUNTRY || r.country === SHIP_CHECK_ORIGIN)) ctx.addIssue({ code: 'custom', path: ['country'], message: 'Import rules need the destination country' });
    if (r.verified && !r.lastVerifiedDate) ctx.addIssue({ code: 'custom', path: ['lastVerifiedDate'], message: 'Enter the date you verified this rule' });
  });

export async function listRules(deps: Deps) {
  const rules = await deps.repos.shipRules.all();
  return rules.sort((a, b) => a.hsPrefix.localeCompare(b.hsPrefix) || a.ruleType.localeCompare(b.ruleType) || a.country.localeCompare(b.country));
}

export async function createRule(deps: Deps, input: unknown, actor: AdminActor) {
  const data = parse(ruleInput, input);
  const now = deps.clock.now().toISOString();
  const rule: ShipRule = { ...data, id: newId(), createdAt: now, updatedAt: now, version: 1 };
  await deps.repos.shipRules.create(rule);
  await audit(deps, actor, 'ship_rule.created', { type: 'SHIP_RULE', id: rule.id }, undefined, rule);
  return rule;
}

export async function updateRule(deps: Deps, id: string, input: unknown, actor: AdminActor) {
  const { expectedVersion, ...rest } = parse(z.object({ expectedVersion: z.number().int().min(1) }).passthrough(), input);
  const data = parse(ruleInput, rest);
  const current = await deps.repos.shipRules.getOrThrow(id, 'Rule');
  if (current.version !== expectedVersion) throw new AppError(409, 'CONFLICT', 'This rule was changed by someone else. Reload and try again.');
  const next = await deps.repos.shipRules.save({ ...current, ...data, internalNotes: data.internalNotes, sourceUrl: data.sourceUrl, lastVerifiedDate: data.lastVerifiedDate }, deps.clock.now().toISOString());
  await audit(deps, actor, 'ship_rule.updated', { type: 'SHIP_RULE', id }, current, next);
  return next;
}

export async function deleteRule(deps: Deps, id: string, actor: AdminActor) {
  const current = await deps.repos.shipRules.getOrThrow(id, 'Rule');
  await deps.repos.shipRules.delete(id);
  await audit(deps, actor, 'ship_rule.deleted', { type: 'SHIP_RULE', id }, current, undefined);
}

/**
 * Adds starter rules that are not in the table yet (matched by seed key), and refreshes starter
 * rules nobody has touched since they were loaded (unverified and never edited) with the latest
 * researched text. Rules a person edited or verified are never overwritten.
 */
export async function loadStarterRules(deps: Deps, actor: AdminActor) {
  const bySeed = new Map((await deps.repos.shipRules.all()).filter((r) => r.seedKey).map((r) => [r.seedKey!, r]));
  const now = deps.clock.now().toISOString();
  const content = (r: Pick<ShipRule, 'status' | 'label' | 'explanation' | 'internalNotes' | 'sourceUrl'>) => JSON.stringify([r.status, r.label, r.explanation, r.internalNotes ?? '', r.sourceUrl ?? '']);
  let added = 0;
  let updated = 0;
  for (const seed of SHIP_RULE_SEED) {
    const current = bySeed.get(seed.seedKey);
    if (!current) {
      await deps.repos.shipRules.create({ ...seed, id: newId(), createdAt: now, updatedAt: now, version: 1, seededAt: now });
      added++;
      continue;
    }
    const untouched = !current.verified && (current.seededAt ? current.seededAt === current.updatedAt : current.version === 1);
    if (!untouched || content(current) === content(seed)) continue;
    const next = { ...current, status: seed.status, label: seed.label, explanation: seed.explanation, internalNotes: seed.internalNotes, sourceUrl: seed.sourceUrl, seededAt: now };
    await deps.repos.shipRules.save(next, now);
    updated++;
  }
  if (added || updated) await audit(deps, actor, 'ship_rule.starter_rules_loaded', { type: 'SHIP_RULE', id: 'STARTER' }, undefined, { added, updated });
  return { added, updated, skipped: SHIP_RULE_SEED.length - added - updated };
}

/** What customers ask about most, and which searches no rule covers yet. */
export async function searchLogSummary(deps: Deps, days = 30) {
  const now = deps.clock.now();
  const from = new Date(now.getTime() - Math.min(Math.max(days, 1), 365) * 86_400_000).toISOString();
  const entries = await deps.repos.shipCheckLog.since(from);
  const results = entries.filter((e) => e.hsCode);

  const group = <K extends string>(items: ShipCheckLogEntry[], keyOf: (e: ShipCheckLogEntry) => K | undefined) => {
    const map = new Map<K, ShipCheckLogEntry[]>();
    for (const e of items) {
      const k = keyOf(e);
      if (k) map.set(k, [...(map.get(k) ?? []), e]);
    }
    return [...map.entries()].sort((a, b) => b[1].length - a[1].length);
  };

  const byVerdict: Record<string, number> = {};
  for (const e of results) if (e.verdict) byVerdict[e.verdict] = (byVerdict[e.verdict] ?? 0) + 1;
  const latest = (list: ShipCheckLogEntry[]) => list[0]!; // entries are newest first

  return {
    days,
    total: entries.length,
    byVerdict,
    unavailable: entries.filter((e) => e.outcome === 'UNAVAILABLE').length,
    needProductName: entries.filter((e) => e.outcome === 'NEED_PRODUCT_NAME').length,
    topProducts: group(results, (e) => e.productText.toLowerCase() || undefined).slice(0, 25).map(([, list]) => ({
      product: latest(list).productText, count: list.length, hsCode: latest(list).hsCode, category: latest(list).category, verdict: latest(list).verdict,
    })),
    topHsCodes: group(results, (e) => e.hsCode).slice(0, 25).map(([hsCode, list]) => ({
      hsCode, count: list.length, category: latest(list).category, verdict: latest(list).verdict,
    })),
    /** HS codes searched where export or import had no rule at all — the rules to add next. */
    missingRules: group(results.filter((e) => e.reviewReasons?.includes('NO_RULE')), (e) => e.hsCode).slice(0, 25).map(([hsCode, list]) => ({
      hsCode, count: list.length, category: latest(list).category, example: latest(list).productText,
    })),
    recent: entries.slice(0, 50),
  };
}

export const channelOf = (context?: string): ShipCheckChannel =>
  context === 'package' ? 'EXPECTED_PACKAGE' : context === 'shopping' ? 'SHOPPING_REQUEST' : 'PUBLIC';

/** The customer's destination: their default delivery address, else their profile country. */
export async function customerDestination(deps: Deps, userId: string, required = true): Promise<string | undefined> {
  const [profile, addresses, config] = await Promise.all([deps.repos.users.get(userId), deps.repos.addresses.listAllByOwner(userId), deps.repos.config.get()]);
  const country = (addresses.find((a) => a.isDefault) ?? addresses[0])?.country ?? profile?.country;
  const supported = country && config.shipCheck.destinations.includes(country.toUpperCase()) ? country.toUpperCase() : undefined;
  if (!supported && required) throw badRequest('We can’t check shipping rules for your destination yet');
  return supported;
}

// ---------------------------------------------------------------------------------------------
// Shopping-request items and expected packages
// ---------------------------------------------------------------------------------------------

/** A category the customer picked in the form. The verdict is recomputed here, never trusted. */
export const providedCheckInput = z.object({
  hsCode: z.string().trim().max(12),
  category: requiredText(160),
  confidence: z.enum(['high', 'medium', 'low']),
});

/**
 * The saved check for one item: the customer's chosen category when given, otherwise an
 * automatic classification of the product name. Undefined when it could not be checked.
 */
export async function checkItem(
  deps: Deps,
  p: { productText: string; destination: string; channel: ShipCheckChannel; provided?: z.infer<typeof providedCheckInput>; source?: ItemShipCheck['source'] },
): Promise<ItemShipCheck | undefined> {
  const config = await deps.repos.config.get();
  let hsCode = p.provided && normalizeHsCode(p.provided.hsCode);
  let category = p.provided?.category;
  let confidence = p.provided?.confidence;
  let cached: boolean | undefined;
  if (!hsCode) {
    try {
      const out = await classifyText(deps, p.productText, p.destination, config.shipCheck.dailyClassificationLimit);
      ({ hsCode, description: category, confidence } = out.classification);
      cached = out.cached;
    } catch (err) {
      if (err instanceof ClassifierUnavailableError) {
        await logSearch(deps, { channel: p.channel, destination: p.destination, source: 'TEXT', productText: p.productText, outcome: 'UNAVAILABLE' });
        return undefined;
      }
      throw err;
    }
  }
  const result = await evaluate(deps, hsCode, p.destination, confidence!);
  if (!p.provided) {
    await logSearch(deps, { channel: p.channel, destination: p.destination, source: 'TEXT', productText: p.productText, outcome: 'RESULT', hsCode, category, confidence, verdict: result.verdict, reviewReasons: result.reviewReasons, cached });
  }
  return {
    hsCode, category: category!, confidence: confidence!, destination: p.destination, verdict: result.verdict,
    checkedAt: deps.clock.now().toISOString(), source: p.source ?? (p.provided ? 'CUSTOMER' : 'AUTO'),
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

/** Items the checker says are not allowed; the customer must confirm before submitting. */
export function prohibitedItems(items: Array<{ productName: string; shipCheck?: ItemShipCheck }>) {
  return items.flatMap((it, index) => (it.shipCheck?.verdict === 'PROHIBITED' ? [{ index, productName: it.productName, ...it.shipCheck }] : []));
}

export const reviewInput = z
  .object({ status: z.enum(['CONFIRMED', 'OVERRIDDEN']), verdict: z.enum(['ALLOWED', 'LIMITED', 'PROHIBITED', 'NEEDS_REVIEW']).optional(), note: text(500).optional() })
  .refine((r) => r.status === 'CONFIRMED' || (r.verdict && r.note), { message: 'An override needs the correct result and a note' });

/** Staff confirm the checker's result or override it with their own (with a note). */
export function reviewedCheck(check: ItemShipCheck | undefined, input: unknown, actor: AdminActor, now: string): ItemShipCheck {
  if (!check) throw badRequest('Run the check first');
  const data = parse(reviewInput, input);
  return { ...check, review: { status: data.status, verdict: data.status === 'CONFIRMED' ? check.verdict : data.verdict!, note: data.note, by: actor.email ?? actor.id, at: now } };
}

/** Reported when an item is "not allowed" and the customer has not confirmed they still want it. */
export function shipCheckConfirmError(flagged: ReturnType<typeof prohibitedItems>) {
  return new AppError(409, 'SHIP_CHECK_CONFIRM', 'Our checker says some items cannot be shipped to your country. Please confirm you still want to send the request.',
    flagged.map((f) => ({ path: `items.${f.index}`, message: `${f.productName}: ${f.category}`, shipCheck: { hsCode: f.hsCode, category: f.category, confidence: f.confidence, verdict: f.verdict } })));
}
