import { z } from 'zod';
import seed from '../../../rootslocker_seed_rules.json';
import {
  ALL_COUNTRIES,
  EU_GROUP,
  HS_PREFIX_PATTERN,
  RESEARCH_CONFIDENCE,
  SHIP_CHECK_ORIGIN,
  SHIP_RULE_TYPES,
  SHIP_STATUSES,
  noticeId,
  parseDataset,
  shipRuleId,
  toDataset,
  type ShipCategory,
  type ShipCheckDataset,
  type ShipDestination,
  type ShipNotice,
  type ShipRule,
  type ShipSource,
} from '@rootslocker/shared';
import { AppError, badRequest } from '../lib/errors';
import { httpUrl, isoDate, parse, requiredText, text } from '../lib/validation';
import { audit } from './audit';
import type { AdminActor, Deps } from './context';
import { loadShipData } from './ship-check';
import { markStale } from './shopping-list';

/**
 * Admin → Can I Ship: rules, categories, destinations, EU members, notices and sources; the
 * "to verify" and "re-verify" lists; JSON import/export in the seed file's shape; loading the
 * starter dataset; retiring the first (Japan-only) draft rules. Every change is audited and
 * rule/category/destination changes mark affected shopping-list items stale for a re-check.
 */
export const STARTER_DATASET = seed as unknown as ShipCheckDataset;

const today = (deps: Deps) => deps.clock.now().toISOString().slice(0, 10);
const optionalUrl = httpUrl.optional().or(z.literal('').transform(() => undefined)).or(z.null().transform(() => undefined));
const countryKey = z.string().trim().toUpperCase().regex(/^([A-Z]{2}|ALL)$/, 'Use a 2-letter country code, EU or ALL');

// ── Rules ─────────────────────────────────────────────────────────────────────────────────────

export const ruleInput = z
  .object({
    ruleType: z.enum(SHIP_RULE_TYPES),
    country: countryKey,
    category: z.string().trim().min(1).max(60),
    status: z.enum(SHIP_STATUSES),
    customerExplanation: requiredText(800),
    internalNotes: text(2000).optional(),
    sourceUrl: optionalUrl,
    researchConfidence: z.enum(RESEARCH_CONFIDENCE),
    maxQuantity: z.object({ value: z.number().positive().max(1_000_000), unit: requiredText(40) }).nullable().optional(),
    verified: z.boolean(),
    lastVerifiedDate: isoDate.optional().or(z.literal('').transform(() => undefined)).or(z.null().transform(() => undefined)),
  })
  .superRefine((r, ctx) => {
    if (r.ruleType === 'export' && r.country !== SHIP_CHECK_ORIGIN) ctx.addIssue({ code: 'custom', path: ['country'], message: 'Export rules are for India (IN)' });
    if (r.ruleType === 'carrier' && r.country !== ALL_COUNTRIES) ctx.addIssue({ code: 'custom', path: ['country'], message: 'Carrier rules apply to ALL destinations' });
    if (r.ruleType === 'import' && (r.country === ALL_COUNTRIES || r.country === SHIP_CHECK_ORIGIN)) ctx.addIssue({ code: 'custom', path: ['country'], message: 'Import rules need a destination country (or EU)' });
  });

async function assertCategory(deps: Deps, id: string) {
  if (!(await deps.repos.shipCategories.get(id))) throw badRequest(`Unknown category "${id}"`);
}

export async function listRules(deps: Deps) {
  const rules = await deps.repos.shipRules.all();
  return rules.sort((a, b) => a.country.localeCompare(b.country) || a.ruleType.localeCompare(b.ruleType) || a.category.localeCompare(b.category));
}

export async function createRule(deps: Deps, input: unknown, actor: AdminActor) {
  const data = parse(ruleInput, input);
  await assertCategory(deps, data.category);
  const now = deps.clock.now().toISOString();
  const rule: ShipRule = { ...data, maxQuantity: data.maxQuantity ?? undefined, id: shipRuleId(data), createdAt: now, updatedAt: now, version: 1 };
  try {
    await deps.repos.shipRules.create(rule);
  } catch (err) {
    if ((err as Error).name === 'VersionConflictError') throw new AppError(409, 'CONFLICT', 'A rule for this type, country and category already exists — edit that one instead.');
    throw err;
  }
  await audit(deps, actor, 'ship_rule.created', { type: 'SHIPCHECK_RULE', id: rule.id }, undefined, rule);
  await markStale(deps, { categories: [rule.category] });
  return rule;
}

export async function updateRule(deps: Deps, id: string, input: unknown, actor: AdminActor) {
  const { expectedVersion, ...rest } = parse(z.object({ expectedVersion: z.number().int().min(1) }).passthrough(), input);
  const data = parse(ruleInput, rest);
  const current = await deps.repos.shipRules.getOrThrow(id, 'Rule');
  if (current.version !== expectedVersion) throw new AppError(409, 'CONFLICT', 'This rule was changed by someone else. Reload and try again.');
  if (shipRuleId(data) !== id) throw badRequest('The rule type, country and category can’t be changed — create a new rule and delete this one.');
  const next = await deps.repos.shipRules.save({
    ...current, ...data, internalNotes: data.internalNotes, sourceUrl: data.sourceUrl, maxQuantity: data.maxQuantity ?? undefined,
    lastVerifiedDate: data.lastVerifiedDate, verifiedBy: data.verified ? current.verifiedBy ?? actor.email : undefined,
  }, deps.clock.now().toISOString());
  await audit(deps, actor, 'ship_rule.updated', { type: 'SHIPCHECK_RULE', id }, current, next);
  await markStale(deps, { ruleIds: [id], categories: [next.category] });
  return next;
}

/** "Mark verified": records who verified the rule and when; customers then see its result. */
export async function verifyRule(deps: Deps, id: string, input: unknown, actor: AdminActor) {
  const { expectedVersion } = parse(z.object({ expectedVersion: z.number().int().min(1) }), input);
  const current = await deps.repos.shipRules.getOrThrow(id, 'Rule');
  if (current.version !== expectedVersion) throw new AppError(409, 'CONFLICT', 'This rule was changed by someone else. Reload and try again.');
  const next = await deps.repos.shipRules.save({ ...current, verified: true, lastVerifiedDate: today(deps), verifiedBy: actor.email ?? actor.id }, deps.clock.now().toISOString());
  await audit(deps, actor, 'ship_rule.verified', { type: 'SHIPCHECK_RULE', id }, current, next);
  await markStale(deps, { ruleIds: [id] });
  return next;
}

export async function deleteRule(deps: Deps, id: string, actor: AdminActor) {
  const current = await deps.repos.shipRules.getOrThrow(id, 'Rule');
  await deps.repos.shipRules.delete(id);
  await audit(deps, actor, 'ship_rule.deleted', { type: 'SHIPCHECK_RULE', id }, current, undefined);
  await markStale(deps, { ruleIds: [id], categories: [current.category] });
}

const CONFIDENCE_ORDER = { low: 0, medium: 1, high: 2 } as const;

/** Unverified rules, low research confidence first, each with its source link. */
export async function rulesToVerify(deps: Deps) {
  return (await deps.repos.shipRules.all())
    .filter((r) => !r.verified)
    .sort((a, b) => CONFIDENCE_ORDER[a.researchConfidence] - CONFIDENCE_ORDER[b.researchConfidence] || a.country.localeCompare(b.country) || a.category.localeCompare(b.category));
}

/** Verified rules last checked more than 6 months ago (or with no date). */
export async function rulesToReverify(deps: Deps) {
  const cutoff = new Date(deps.clock.now());
  cutoff.setUTCMonth(cutoff.getUTCMonth() - 6);
  const limit = cutoff.toISOString().slice(0, 10);
  return (await deps.repos.shipRules.all())
    .filter((r) => r.verified && (!r.lastVerifiedDate || r.lastVerifiedDate < limit))
    .sort((a, b) => (a.lastVerifiedDate ?? '').localeCompare(b.lastVerifiedDate ?? ''));
}

// ── Categories, destinations, EU members, notices, sources ───────────────────────────────────

const categoryInput = z.object({
  id: z.string().trim().regex(/^[a-z][a-z0-9_]{1,59}$/, 'Use lowercase letters, digits and _ (e.g. dairy_ghee)'),
  name: requiredText(160),
  hsPrefixes: z.array(z.string().trim().regex(HS_PREFIX_PATTERN, 'HS prefixes have 2, 4 or 6 digits')).max(60),
});

export async function upsertCategory(deps: Deps, input: unknown, actor: AdminActor) {
  const data = parse(categoryInput, input);
  const current = await deps.repos.shipCategories.get(data.id);
  await deps.repos.shipCategories.put(data);
  await audit(deps, actor, current ? 'ship_category.updated' : 'ship_category.created', { type: 'SHIPCHECK_CATEGORY', id: data.id }, current, data);
  await markStale(deps, { categories: [data.id], prefixMatched: true });
  return data;
}

export async function deleteCategory(deps: Deps, id: string, actor: AdminActor) {
  const current = await deps.repos.shipCategories.get(id);
  if (!current) throw new AppError(404, 'NOT_FOUND', 'Category not found');
  if ((await deps.repos.shipRules.all()).some((r) => r.category === id)) throw badRequest('Delete or move the rules that use this category first');
  await deps.repos.shipCategories.delete(id);
  await audit(deps, actor, 'ship_category.deleted', { type: 'SHIPCHECK_CATEGORY', id }, current, undefined);
  await markStale(deps, { categories: [id], prefixMatched: true });
}

const destinationInput = z.object({ code: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'Use a 2-letter country code (or EU)'), name: requiredText(120), active: z.boolean() });

export async function upsertDestination(deps: Deps, input: unknown, actor: AdminActor) {
  const data = parse(destinationInput, input);
  const current = await deps.repos.shipDestinations.get(data.code);
  await deps.repos.shipDestinations.put(data);
  await audit(deps, actor, current ? 'ship_destination.updated' : 'ship_destination.created', { type: 'SHIPCHECK_DESTINATION', id: data.code }, current, data);
  const affected = data.code === EU_GROUP ? (await deps.repos.shipMeta.getEuMembers()) ?? [] : [data.code];
  await markStale(deps, { destinations: affected });
  return data;
}

export async function deleteDestination(deps: Deps, code: string, actor: AdminActor) {
  const current = await deps.repos.shipDestinations.get(code);
  if (!current) throw new AppError(404, 'NOT_FOUND', 'Destination not found');
  await deps.repos.shipDestinations.delete(code);
  await audit(deps, actor, 'ship_destination.deleted', { type: 'SHIPCHECK_DESTINATION', id: code }, current, undefined);
}

export async function setEuMembers(deps: Deps, input: unknown, actor: AdminActor) {
  const { members } = parse(z.object({ members: z.array(z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/)).max(40) }), input);
  const current = (await deps.repos.shipMeta.getEuMembers()) ?? [];
  const next = [...new Set(members)].sort();
  await deps.repos.shipMeta.setEuMembers(next);
  await audit(deps, actor, 'ship_eu_members.updated', { type: 'SHIPCHECK_META', id: 'EU_MEMBERS' }, { members: current }, { members: next });
  await markStale(deps, { destinations: [...new Set([...current, ...next])] });
  return { members: next };
}

const noticeInput = z.object({
  id: z.string().trim().max(60).optional(),
  country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/),
  severity: z.enum(['info', 'warning']),
  text: requiredText(600),
  sourceUrl: optionalUrl,
  verified: z.boolean(),
  active: z.boolean(),
  internalNotes: text(2000).optional(),
});

export async function upsertNotice(deps: Deps, input: unknown, actor: AdminActor) {
  const data = parse(noticeInput, input);
  const notice: ShipNotice = { ...data, id: data.id || noticeId(data.country, data.text) };
  const current = await deps.repos.shipNotices.get(notice.id);
  await deps.repos.shipNotices.put(notice);
  await audit(deps, actor, current ? 'ship_notice.updated' : 'ship_notice.created', { type: 'SHIPCHECK_NOTICE', id: notice.id }, current, notice);
  return notice;
}

export async function deleteNotice(deps: Deps, id: string, actor: AdminActor) {
  const current = await deps.repos.shipNotices.get(id);
  if (!current) throw new AppError(404, 'NOT_FOUND', 'Notice not found');
  await deps.repos.shipNotices.delete(id);
  await audit(deps, actor, 'ship_notice.deleted', { type: 'SHIPCHECK_NOTICE', id }, current, undefined);
}

const sourceInput = z.object({ key: z.string().trim().regex(/^[A-Z0-9_]{2,60}$/, 'Use capitals, digits and _ (e.g. JP_AQS)'), url: httpUrl });

export async function upsertSource(deps: Deps, input: unknown, actor: AdminActor) {
  const data = parse(sourceInput, input);
  const current = await deps.repos.shipSources.get(data.key);
  await deps.repos.shipSources.put(data);
  await audit(deps, actor, current ? 'ship_source.updated' : 'ship_source.created', { type: 'SHIPCHECK_SOURCE', id: data.key }, current, data);
  return data;
}

export async function deleteSource(deps: Deps, key: string, actor: AdminActor) {
  const current = await deps.repos.shipSources.get(key);
  if (!current) throw new AppError(404, 'NOT_FOUND', 'Source not found');
  await deps.repos.shipSources.delete(key);
  await audit(deps, actor, 'ship_source.deleted', { type: 'SHIPCHECK_SOURCE', id: key }, current, undefined);
}

/** Everything in the admin page (rules carry internal notes — admin only). */
export async function adminOverview(deps: Deps) {
  const data = await loadShipData(deps);
  return { ...data, rules: data.rules.sort((a, b) => a.country.localeCompare(b.country) || a.ruleType.localeCompare(b.ruleType) || a.category.localeCompare(b.category)) };
}

// ── Import / export / starter dataset ───────────────────────────────────────────────────────

const datasetSchema = z.object({
  meta: z.object({ destinations: z.record(z.string(), z.string()), eu_members: z.array(z.string()) }).passthrough(),
  sources: z.record(z.string(), z.string()),
  categories: z.array(z.object({ id: z.string(), name: z.string(), hs_prefixes: z.array(z.string()) })),
  country_notices: z.array(z.object({ country: z.string(), severity: z.enum(['info', 'warning']), text: z.string(), source_url: z.string().nullable(), verified: z.boolean(), internal_notes: z.string() }).passthrough()),
  rules: z.array(z.object({
    rule_type: z.enum(SHIP_RULE_TYPES), country: z.string(), category: z.string(), status: z.enum(SHIP_STATUSES), customer_explanation: z.string(),
    internal_notes: z.string(), source_url: z.string().nullable(), research_confidence: z.enum(RESEARCH_CONFIDENCE),
    max_quantity: z.object({ value: z.number(), unit: z.string() }).nullable(), verified: z.boolean(), last_verified_date: z.string().nullable(),
  }).passthrough()),
}).passthrough();

type Counts = { added: number; updated: number; unchanged: number };
const counts = (): Counts => ({ added: 0, updated: 0, unchanged: 0 });
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Loads a dataset. `add-missing` (seeding) only adds records that don't exist yet and never
 * changes existing ones. `merge` (bulk edit) also updates existing records to match the file.
 * Values are stored exactly as given — including `verified`.
 */
export async function importDataset(deps: Deps, dataset: unknown, mode: 'add-missing' | 'merge', actor: AdminActor) {
  const parsed = parseDataset(parse(datasetSchema, dataset) as unknown as ShipCheckDataset);
  const r = deps.repos;
  const result = { categories: counts(), destinations: counts(), sources: counts(), notices: counts(), rules: counts(), euMembers: 'unchanged' as 'unchanged' | 'set' };
  const changedRules: string[] = [];
  const changedCategories: string[] = [];

  async function upsert<T extends object>(list: T[], repo: { get(k: string): Promise<T | undefined>; put(v: T): Promise<void> }, key: (t: T) => string, c: Counts, onChange?: (t: T) => void) {
    for (const item of list) {
      const current = await repo.get(key(item));
      if (!current) { await repo.put(item); c.added++; onChange?.(item); }
      else if (mode === 'merge' && !same(current, item)) { await repo.put(item); c.updated++; onChange?.(item); }
      else c.unchanged++;
    }
  }
  await upsert<ShipCategory>(parsed.categories, r.shipCategories, (x) => x.id, result.categories, (x) => changedCategories.push(x.id));
  await upsert<ShipDestination>(parsed.destinations, r.shipDestinations, (x) => x.code, result.destinations);
  await upsert<ShipSource>(parsed.sources, r.shipSources, (x) => x.key, result.sources);
  await upsert<ShipNotice>(parsed.notices, r.shipNotices, (x) => x.id, result.notices);

  const eu = await r.shipMeta.getEuMembers();
  if (!eu || (mode === 'merge' && !same([...eu].sort(), [...parsed.euMembers].sort()))) {
    await r.shipMeta.setEuMembers(parsed.euMembers);
    result.euMembers = 'set';
  }

  const now = deps.clock.now().toISOString();
  for (const rule of parsed.rules) {
    const current = await r.shipRules.get(rule.id);
    if (!current) {
      await r.shipRules.create({ ...rule, createdAt: now, updatedAt: now, version: 1 });
      result.rules.added++;
      changedRules.push(rule.id);
      changedCategories.push(rule.category);
    } else if (mode === 'merge') {
      const { createdAt, updatedAt, version, ...comparable } = current;
      if (same({ ...comparable, verifiedBy: comparable.verifiedBy ?? undefined }, { ...rule, verifiedBy: rule.verifiedBy ?? undefined })) { result.rules.unchanged++; continue; }
      await r.shipRules.save({ ...current, ...rule, createdAt, updatedAt, version }, now);
      result.rules.updated++;
      changedRules.push(rule.id);
    } else result.rules.unchanged++;
  }

  await audit(deps, actor, mode === 'merge' ? 'ship_dataset.imported' : 'ship_dataset.seeded', { type: 'SHIPCHECK_DATASET', id: 'DATASET' }, undefined, result);
  if (changedRules.length || changedCategories.length || result.euMembers === 'set') {
    await markStale(deps, { ruleIds: changedRules, categories: [...new Set(changedCategories)], prefixMatched: changedCategories.length > 0, destinations: result.euMembers === 'set' ? parsed.euMembers : [] });
  }
  return result;
}

export async function exportDataset(deps: Deps) {
  const data = await loadShipData(deps);
  return toDataset({ ...data, rules: data.rules.sort((a, b) => a.id.localeCompare(b.id)), generated: today(deps) });
}

/**
 * Retires the rules from the first, Japan-only checker. Any that a person edited or verified are
 * returned (and kept in the audit log) as a backup before deletion.
 */
export async function retireLegacyRules(deps: Deps, actor: AdminActor) {
  const legacy = await deps.repos.legacyShipRules.all();
  const backup = legacy.filter((r) => r.verified === true || Number(r.version ?? 1) > 1 || !r.seedKey);
  for (const r of legacy) await deps.repos.legacyShipRules.delete(r.id);
  if (legacy.length) await audit(deps, actor, 'ship_rule.legacy_retired', { type: 'SHIP_RULE', id: 'LEGACY' }, { backup }, { retired: legacy.length });
  return { retired: legacy.length, backup };
}

/** Loads rootslocker_seed_rules.json (add-missing only) and retires the legacy draft rules. */
export async function loadStarterDataset(deps: Deps, actor: AdminActor) {
  const imported = await importDataset(deps, STARTER_DATASET, 'add-missing', actor);
  const legacy = await retireLegacyRules(deps, actor);
  return { ...imported, legacy };
}

// ── One-off data change: devices vs power banks ───────────────────────────────────────────

/** The records that split "electronics with lithium batteries" into devices and power banks (from the seed file). */
const BATTERY_CATEGORY_IDS = ['electronics_battery', 'power_banks'];
const BATTERY_RULE_IDS = ['carrier.ALL.electronics_battery', 'carrier.ALL.power_banks'];

/**
 * Brings an existing database in line with the seed file for the battery rules only (the seed loader never changes
 * records that already exist): devices with a built-in battery become "allowed with limits" and power banks and loose
 * batteries "not shippable", as carrier rules for every destination. Country import rules are not touched. With
 * `apply: false` nothing is written; the returned plan shows each record's before and after.
 */
export async function migrateBatteryRules(deps: Deps, actor: AdminActor, opts: { apply: boolean }) {
  const parsed = parseDataset(STARTER_DATASET);
  const r = deps.repos;
  const now = deps.clock.now().toISOString();
  const plan: Array<{ kind: 'category' | 'rule'; id: string; action: 'add' | 'update' | 'unchanged'; before?: unknown; after: unknown }> = [];
  for (const cat of parsed.categories.filter((c) => BATTERY_CATEGORY_IDS.includes(c.id))) {
    const current = await r.shipCategories.get(cat.id);
    const action = !current ? 'add' : same(current, cat) ? 'unchanged' : 'update';
    plan.push({ kind: 'category', id: cat.id, action, before: current, after: cat });
    if (opts.apply && action !== 'unchanged') await r.shipCategories.put(cat);
  }
  for (const rule of parsed.rules.filter((x) => BATTERY_RULE_IDS.includes(x.id))) {
    const current = await r.shipRules.get(rule.id);
    const { createdAt: _c, updatedAt: _u, version: _v, ...comparable } = current ?? ({} as Record<string, unknown>);
    const action = !current ? 'add' : same({ ...comparable, verifiedBy: (comparable as { verifiedBy?: string }).verifiedBy ?? undefined }, { ...rule, verifiedBy: rule.verifiedBy ?? undefined }) ? 'unchanged' : 'update';
    plan.push({ kind: 'rule', id: rule.id, action, before: current && { status: current.status, verified: current.verified, customerExplanation: current.customerExplanation }, after: { status: rule.status, verified: rule.verified, customerExplanation: rule.customerExplanation } });
    if (!opts.apply || action === 'unchanged') continue;
    if (current) await r.shipRules.save({ ...current, ...rule, createdAt: current.createdAt, updatedAt: current.updatedAt, version: current.version }, now);
    else await r.shipRules.create({ ...rule, createdAt: now, updatedAt: now, version: 1 });
  }
  const changed = plan.filter((p) => p.action !== 'unchanged');
  if (opts.apply && changed.length) {
    await audit(deps, actor, 'ship_rules.batteries_split', { type: 'SHIPCHECK_DATASET', id: 'BATTERIES' }, undefined, { changed: changed.map((c) => `${c.kind}:${c.id}:${c.action}`) });
    await markStale(deps, { ruleIds: BATTERY_RULE_IDS, categories: BATTERY_CATEGORY_IDS, prefixMatched: true });
  }
  return { applied: opts.apply, plan };
}
