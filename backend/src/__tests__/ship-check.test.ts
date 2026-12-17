import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
import { SHIP_TOPICS, resolveTopicPages, type ShipCheckDataset, type ShoppingListItem } from '@rootslocker/shared';
import { adminRouter } from '../api/admin-routes';
import { customerRouter } from '../api/customer-routes';
import { publicRouter } from '../api/public-routes';
import { resolveAdminAuth, resolveAnonymous, resolveCustomerAuth } from '../auth/context';
import { AnthropicHsClassifier, ClassifierUnavailableError, KeywordHsClassifier, sanitizeClassification, type HsClassifier } from '../integrations/hs-classifier';
import { HttpProductPageReader, allowedDomainOf, extractProductInfo, isPrivateAddress } from '../integrations/product-page';
import { createHttpHandler } from '../lib/http';
import { updateConfig } from '../services/config';
import type { Deps } from '../services/context';
import * as shipCheck from '../services/ship-check';
import * as admin from '../services/ship-check-admin';
import * as list from '../services/shopping-list';
import { ADMIN, customer, drain, event, testDeps } from './helpers';

const ip = (n = 1) => [{ kind: 'ip' as const, ip: `203.0.113.${n}` }];
const classify = (deps: Deps, query: string, destination = 'JP', extra: Record<string, unknown> = {}, who = ip()) => shipCheck.classifyProduct(deps, { query, destination, ...extra }, who);
const statusOf = async (deps: Deps, query: string, destination: string, extra: Record<string, unknown> = {}) => {
  const res = await classify(deps, query, destination, extra);
  if (res.status !== 'OK') throw new Error(`no result: ${res.status}`);
  return res.result.status;
};

async function seeded() {
  const t = testDeps();
  await admin.loadStarterDataset(t.deps, ADMIN);
  return t;
}

/** Marks rules verified through the admin action (records name and date). */
async function verify(deps: Deps, ...ids: string[]) {
  for (const id of ids) {
    const rule = await deps.repos.shipRules.getOrThrow(id);
    await admin.verifyRule(deps, id, { expectedVersion: rule.version }, ADMIN);
  }
}
const verifyAll = async (deps: Deps) => verify(deps, ...(await deps.repos.shipRules.all()).map((r) => r.id));

describe('seeding', () => {
  it('loads every record from the seed file exactly as given', async () => {
    const { deps } = await seeded();
    const d = await admin.adminOverview(deps);
    expect(d.rules).toHaveLength(121);
    // Everything is unverified except the two battery carrier rules (the owner's decision).
    expect(d.rules.filter((r) => r.verified).map((r) => r.id).sort()).toEqual(['carrier.ALL.electronics_battery', 'carrier.ALL.power_banks']);
    expect(d.categories).toHaveLength(25 + 1); // + wildlife_products, referenced by a rule
    expect(d.destinations.map((x) => x.code).sort()).toEqual(['AE', 'AU', 'CA', 'EU', 'GB', 'JP', 'US']);
    expect(d.euMembers).toHaveLength(27);
    expect(d.sources).toHaveLength(24);
    expect(d.notices).toHaveLength(2);
    expect(d.rules.find((r) => r.id === 'import.CA.dairy_ghee')).toMatchObject({
      status: 'prohibited', researchConfidence: 'high', customerExplanation: expect.stringContaining('Ghee, butter and milk powder aren’t allowed'.replace('’', "'")),
    });
  });

  it('is idempotent and never overwrites edits', async () => {
    const { deps } = await seeded();
    const rule = await deps.repos.shipRules.getOrThrow('import.JP.cosmetics');
    await admin.updateRule(deps, rule.id, { ...rule, customerExplanation: 'Our wording', expectedVersion: rule.version }, ADMIN);
    const again = await admin.loadStarterDataset(deps, ADMIN);
    expect(again.rules).toEqual({ added: 0, updated: 0, unchanged: 121 });
    expect(again.categories.added).toBe(0);
    expect((await deps.repos.shipRules.getOrThrow('import.JP.cosmetics')).customerExplanation).toBe('Our wording');
  });

  it('retires the old Japan-only draft rules, backing up edited ones', async () => {
    const { deps } = testDeps();
    const put = (id: string, extra: Record<string, unknown>) => (deps.repos as unknown as { shipRules: { store: { put(i: object): Promise<void> } } }).shipRules.store.put({ PK: `SHIPRULE#${id}`, SK: 'META', _type: 'SHIP_RULE', GSI3PK: 'TYPE#SHIP_RULE', GSI3SK: id, id, ...extra });
    await put('old1', { seedKey: 'IMPORT:JP:04', verified: false, version: 1 });
    await put('old2', { seedKey: 'IMPORT:JP:09', verified: true, version: 3 });
    const res = await admin.loadStarterDataset(deps, ADMIN);
    expect(res.legacy).toMatchObject({ retired: 2, backup: [expect.objectContaining({ id: 'old2' })] });
    expect(await deps.repos.legacyShipRules.all()).toEqual([]);
  });
});

describe('public checker', () => {
  it('offers countries (EU members by name, never "EU") and our categories', async () => {
    const { deps } = await seeded();
    const o = await shipCheck.publicOptions(deps);
    expect(o.countries.map((c) => c.code)).toContain('DE');
    expect(o.countries.map((c) => c.code)).not.toContain('EU');
    expect(o.countries.find((c) => c.code === 'DE')?.name).toBe('Germany');
    expect(o.categories.find((c) => c.id === 'dairy_ghee')?.name).toContain('Ghee');
    expect(o.whatsappNumber).toBe('917994972262');
  });

  it('publishes rule data for the topic pages without internal notes or reviewer names', async () => {
    const { deps } = await seeded();
    await verify(deps, 'import.GB.clothing');
    const out = await shipCheck.publicRules(deps);
    expect(out.rules).toHaveLength(121);
    expect(out.rules.find((r) => r.id === 'import.GB.clothing')).toMatchObject({ verified: true, lastVerifiedDate: expect.any(String), status: 'allowed' });
    const json = JSON.stringify(out);
    expect(json).not.toContain('internalNotes');
    expect(json).not.toContain('verifiedBy');
    expect(json).not.toContain('researchConfidence');
    expect(out.euMembers).toContain('IE');
    expect(out.whatsappNumber).toBe('917994972262');
  });

  it('gives every "Can I send X to Y?" page the same verdict as the live checker for its prefilled search', async () => {
    const { deps } = await seeded();
    await verifyAll(deps);
    const data = await shipCheck.loadShipData(deps);
    const { published, skipped } = resolveTopicPages(data);
    expect(published.length + skipped.length).toBe(SHIP_TOPICS.length);
    expect(published.length).toBeGreaterThan(30);
    for (const [i, p] of published.entries()) {
      const live = await classify(deps, p.topic.query, p.topic.destination, {}, ip(i + 1)); // one IP per check: stay under the rate limit
      if (live.status !== 'OK') throw new Error(`${p.topic.slug}: ${live.status}`);
      expect({ slug: p.topic.slug, status: live.result.status, categories: live.result.categoryIds }).toEqual({ slug: p.topic.slug, status: p.result.status, categories: [p.topic.category] });
    }
  });

  it('shows "we’ll check this" for everything before rules are verified', async () => {
    const { deps } = await seeded();
    for (const [q, dests] of [['Patanjali cow ghee 1L', ['CA', 'GB', 'DE', 'AU']], ['MDH garam masala', ['CA', 'AU']], ['Basmati rice 5kg', ['JP', 'AU']], ['Khus khus 200g', ['AE']]] as const) {
      for (const d of dests) expect(await statusOf(deps, q, d)).toBe('needs_review');
    }
    const res = await classify(deps, 'Lakme lipstick', 'JP', { quantity: 30 });
    expect(res).toMatchObject({ status: 'OK', classification: { category: 'cosmetics' }, result: { status: 'needs_review', reviewReasons: ['UNVERIFIED_RULE'] } });
    // Power banks are the one exception: the owner decided they are never shippable, so that carrier rule is already verified.
    for (const d of ['JP', 'US']) expect(await statusOf(deps, 'Power bank 20000mAh', d)).toBe('restricted');
  });

  it('gives the seed status once the rules are verified', async () => {
    const { deps } = await seeded();
    await verifyAll(deps);
    for (const d of ['CA', 'GB', 'DE', 'FR', 'AU']) expect(await statusOf(deps, 'Patanjali cow ghee 1L', d)).toBe('prohibited');
    expect(await statusOf(deps, 'MDH garam masala', 'CA')).toBe('limited');
    expect(await statusOf(deps, 'MDH garam masala', 'AU')).toBe('restricted');
    expect(await statusOf(deps, 'Basmati rice 5kg', 'JP')).toBe('restricted');
    expect(await statusOf(deps, 'Basmati rice 5kg', 'AU')).toBe('prohibited');
    expect(await statusOf(deps, 'Khus khus 200g', 'AE')).toBe('prohibited');

    const lipstick = await classify(deps, 'Lakme lipstick', 'JP', { quantity: 30 });
    if (lipstick.status !== 'OK') throw new Error('expected a result');
    expect(lipstick.result.status).toBe('limited');
    expect(lipstick.result.rules.import[0]).toMatchObject({ quantityExceeded: { limit: 24, unit: 'pieces per item', quantity: 30 } });

    for (const d of ['JP', 'US', 'CA', 'GB', 'AU', 'AE', 'DE']) {
      const pb = await classify(deps, 'Power bank 20000mAh', d);
      if (pb.status !== 'OK') throw new Error('expected a result');
      expect(pb.result.rules.carrier).toEqual([expect.objectContaining({ ruleId: 'carrier.ALL.power_banks', status: 'restricted' })]);
    }
  });

  it('applies EU rules to member states, and a country rule overrides them', async () => {
    const { deps } = await seeded();
    await verifyAll(deps);
    const de = await classify(deps, 'Patanjali cow ghee 1L', 'DE');
    if (de.status !== 'OK') throw new Error('expected a result');
    expect(de.result.rules.import[0]).toMatchObject({ ruleId: 'import.EU.dairy_ghee', country: 'EU' });

    await admin.createRule(deps, { ruleType: 'import', country: 'DE', category: 'dairy_ghee', status: 'limited', customerExplanation: 'Germany test override', researchConfidence: 'low', verified: true, lastVerifiedDate: '2026-09-01' }, ADMIN);
    expect(await statusOf(deps, 'Patanjali cow ghee 1L', 'DE')).toBe('limited');
    expect(await statusOf(deps, 'Patanjali cow ghee 1L', 'FR')).toBe('prohibited');
  });

  it('shows country notices, and never shows internal notes', async () => {
    const { deps } = await seeded();
    const res = await classify(deps, 'Patanjali cow ghee 1L', 'US');
    expect(res.notices).toEqual([expect.objectContaining({ severity: 'warning', text: expect.stringContaining('de minimis') })]);
    expect(JSON.stringify(res)).not.toContain('Check APHIS ACIR'); // internal note of import.US.dairy_ghee
    expect(JSON.stringify(res)).not.toContain('EO 14324'); // internal note of the US notice
  });

  it('low confidence and unknown products need review', async () => {
    const { deps } = await seeded();
    await verifyAll(deps);
    expect(await classify(deps, 'gift for my mother', 'JP')).toMatchObject({ status: 'OK', classification: { confidence: 'low', category: 'other' }, result: { status: 'needs_review', reviewReasons: expect.arrayContaining(['LOW_CONFIDENCE']) } });
  });

  it('a customer can pick an alternative code or a category (no AI call)', async () => {
    const { deps } = await seeded();
    await verifyAll(deps);
    expect(await shipCheck.checkSelection(deps, { category: 'books', destination: 'JP', productLabel: 'Malayalam novel' })).toMatchObject({ result: { status: 'allowed', categoryBasis: 'CUSTOMER' }, categoryNames: ['Books and printed matter'] });
    expect(await shipCheck.checkSelection(deps, { hsCode: '0405.10', destination: 'CA' })).toMatchObject({ result: { status: 'prohibited', categoryIds: ['dairy_ghee'], categoryBasis: 'HS_PREFIX' } });
    await expect(shipCheck.checkSelection(deps, { category: 'nope', destination: 'JP' })).rejects.toMatchObject({ statusCode: 400 });
    await expect(shipCheck.checkSelection(deps, { category: 'books', destination: 'JP', confidence: 'high' })).rejects.toMatchObject({ statusCode: 400 });
  });

  it('rejects destinations we don’t cover, and "EU" itself', async () => {
    const { deps } = await seeded();
    await expect(classify(deps, 'ghee', 'BR')).rejects.toMatchObject({ statusCode: 400 });
    await expect(classify(deps, 'ghee', 'EU')).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe('classification', () => {
  it('rate-limits per IP', async () => {
    const { deps } = await seeded();
    for (let i = 0; i < 20; i++) await classify(deps, 'MDH garam masala', 'JP', {}, ip(7));
    await expect(classify(deps, 'MDH garam masala', 'JP', {}, ip(7))).rejects.toMatchObject({ statusCode: 429 });
    expect(await classify(deps, 'MDH garam masala', 'JP', {}, ip(8))).toMatchObject({ status: 'OK' });
  });

  it('rate-limits signed-in customers per user as well as per IP', async () => {
    const { deps } = await seeded();
    const who = (n: number) => [{ kind: 'customer' as const, userId: 'c1' }, { kind: 'ip' as const, ip: `198.51.${Math.floor(n / 200)}.${n % 200}` }];
    for (let i = 0; i < 100; i++) await shipCheck.rateLimit(deps, who(i)); // a different IP each time
    await expect(shipCheck.rateLimit(deps, who(500))).rejects.toMatchObject({ statusCode: 429 }); // new IP, same user
  });

  it('caches by product text and category list, and respects the daily limit', async () => {
    const { deps } = await seeded();
    let calls = 0;
    const counting: HsClassifier = { name: 'counting', classify: async (i) => { calls++; return new KeywordHsClassifier().classify(i); } };
    deps.hsClassifier = counting;
    // (Products we know by name, like ghee, never reach the AI at all, see 'one answer everywhere'; use an unknown one.)
    await classify(deps, 'Handwoven jute basket');
    await classify(deps, '  handwoven JUTE basket ');
    expect(calls).toBe(1);
    await admin.upsertCategory(deps, { id: 'test_cat', name: 'Test', hsPrefixes: [] }, ADMIN); // category list changed
    await classify(deps, 'Handwoven jute basket');
    expect(calls).toBe(2);
    const config = await deps.repos.config.get();
    await updateConfig(deps, { expectedVersion: config.version, shipCheck: { ...config.shipCheck, dailyClassificationLimit: 2 } }, ADMIN);
    expect(await classify(deps, 'terracotta flower pot')).toEqual(expect.objectContaining({ status: 'UNAVAILABLE', reason: 'DAILY_LIMIT' }));
  });

  it('reports the AI being down as "unavailable" (with notices), not as an error', async () => {
    const { deps } = await seeded();
    deps.hsClassifier = { name: 'down', classify: async () => { throw new ClassifierUnavailableError('API_ERROR'); } };
    expect(await classify(deps, 'terracotta flower pot', 'US')).toMatchObject({ status: 'UNAVAILABLE', reason: 'API_ERROR', notices: [expect.anything()] });
  });

  it('sends our category list to the AI and keeps only known categories', async () => {
    let sent: { system?: string } = {};
    const fake = (out: unknown) => () => ({ beta: { messages: { parse: async (params: { system?: string }) => { sent = params; return out; } } } }) as unknown as Anthropic;
    const categories = [{ id: 'dairy_ghee', name: 'Ghee, butter' }, { id: 'spices', name: 'Spices' }];
    const c = new AnthropicHsClassifier(async () => 'sk-ant-test-key-123', 'claude-sonnet-5-5', fake({
      stop_reason: 'end_turn', parsed_output: { hs_code: '040590', description: 'Ghee', confidence: 'high', category: 'dairy_ghee', alternatives: [{ hs_code: '040510', description: 'Butter' }] },
    }));
    expect(await c.classify({ productText: 'ghee', destination: 'CA', categories })).toEqual({ hsCode: '040590', description: 'Ghee', confidence: 'high', category: 'dairy_ghee', alternatives: [{ hsCode: '040510', description: 'Butter' }] });
    expect(sent.system).toContain('- dairy_ghee: Ghee, butter');
    expect(sent.system).toContain('- other: none of the above');
    expect(sanitizeClassification({ hsCode: '040590', description: 'x', confidence: 'high', alternatives: [], category: 'made_up' }, categories).category).toBe('other');
    await expect(new AnthropicHsClassifier(async () => 'sk-ant-test-key-123', 'm', fake({ stop_reason: 'refusal', parsed_output: null })).classify({ productText: 'x', destination: 'JP', categories })).rejects.toMatchObject({ reason: 'NO_RESULT' });
    await expect(new AnthropicHsClassifier(async () => null, 'm', fake({})).classify({ productText: 'x', destination: 'JP', categories })).rejects.toMatchObject({ reason: 'NOT_CONFIGURED' });
  });
});

describe('product links', () => {
  it('uses the page title for a known shop, and asks for the product name otherwise', async () => {
    const { deps } = await seeded();
    expect(await classify(deps, 'https://www.amazon.in/Patanjali-Cow-Ghee-1L/dp/B00')).toMatchObject({ status: 'OK', source: 'URL', productLabel: 'Patanjali Cow Ghee 1L', classification: { category: 'dairy_ghee' } });
    expect(await classify(deps, 'https://www.amazon.in/dp/B00XYZ')).toMatchObject({ status: 'NEED_PRODUCT_NAME' });
    expect(await classify(deps, 'https://evil.example/Patanjali-Cow-Ghee')).toMatchObject({ status: 'NEED_PRODUCT_NAME' });
  });

  it('only fetches known shops over HTTPS, re-checks redirects and refuses private addresses', async () => {
    const domains = ['amazon.in', 'amzn.in'];
    expect(allowedDomainOf(new URL('https://www.amazon.in/x'), domains)).toBe('amazon.in');
    expect(allowedDomainOf(new URL('http://www.amazon.in/x'), domains)).toBeUndefined();
    expect(allowedDomainOf(new URL('https://amazon.in.evil.com/x'), domains)).toBeUndefined();
    expect(['10.0.0.1', '127.0.0.1', '169.254.169.254', '192.168.1.1', '::1', 'fd00::1'].every(isPrivateAddress)).toBe(true);
    const fetched: string[] = [];
    const fakeFetch = (routes: Record<string, () => Response>) => (async (u: URL | string) => { fetched.push(String(u)); return routes[String(u)]?.() ?? new Response('nope', { status: 404 }); }) as typeof fetch;
    const offsite = new HttpProductPageReader(fakeFetch({ 'https://amzn.in/d/abc': () => new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/' } }) }), async () => ['52.95.120.1']);
    expect(await offsite.read('https://amzn.in/d/abc', domains)).toBeNull();
    expect(fetched).not.toContain('http://169.254.169.254/latest/');
    expect(extractProductInfo('<title> MDH Garam &amp; Masala </title><meta content="Spice blend" name="description">')).toEqual({ title: 'MDH Garam & Masala', description: 'Spice blend' });
  });
});

describe('shopping list', () => {
  async function setup() {
    const t = await seeded();
    await customer(t.deps, 'c1', 'JP');
    return t;
  }
  const who = [{ kind: 'customer' as const, userId: 'c1' }];
  const statuses = async (deps: Deps) => Object.fromEntries((await list.getShoppingList(deps, 'c1')).items.map((i) => [i.productName, i.check?.result.status ?? i.checkState]));

  it('asks for a destination once (suggesting the profile country) and saves it', async () => {
    const { deps } = await setup();
    expect(await list.getShoppingList(deps, 'c1')).toMatchObject({ destination: null, suggestedDestination: 'JP' });
    await list.setDestination(deps, 'c1', { country: 'DE' });
    expect(await list.getShoppingList(deps, 'c1')).toMatchObject({ destination: 'DE' });
    expect((await deps.repos.users.get('c1'))?.destinationCountry).toBe('DE');
    await expect(list.setDestination(deps, 'c1', { country: 'EU' })).rejects.toMatchObject({ statusCode: 400 });
  });

  it('checks items in the background, stores rule ids and versions, and summarises', async () => {
    const { deps } = await setup();
    await list.setDestination(deps, 'c1', { country: 'CA' });
    await verify(deps, 'import.CA.dairy_ghee', 'carrier.ALL.dairy_ghee', 'import.CA.spices', 'import.CA.books');
    const ghee = await list.addListItem(deps, 'c1', { productName: 'Patanjali cow ghee 1L' }, who);
    expect(ghee.checkState).toBe('PENDING'); // returned instantly; checked in the background
    await list.addListItem(deps, 'c1', { productName: 'MDH garam masala', quantity: 2 }, who);
    await list.addListItem(deps, 'c1', { productName: 'Malayalam novel book' }, who);
    await list.addListItem(deps, 'c1', { productName: 'gift for my mother' }, who);
    await drain(deps);
    expect(await statuses(deps)).toEqual({ 'Patanjali cow ghee 1L': 'prohibited', 'MDH garam masala': 'limited', 'Malayalam novel book': 'allowed', 'gift for my mother': 'needs_review' });
    const saved = (await list.getShoppingList(deps, 'c1')).items.find((i) => i.productName.startsWith('Patanjali'))!;
    expect(saved.check?.result.ruleRefs).toEqual(expect.arrayContaining([{ id: 'import.CA.dairy_ghee', version: 2 }, { id: 'carrier.ALL.dairy_ghee', version: 2 }]));
    expect((await list.getShoppingList(deps, 'c1')).summary).toEqual({ total: 4, allowed: 1, limited: 1, review: 1, notAllowed: 1, checking: 0 });
  });

  it('re-checks every item when the destination changes', async () => {
    const { deps } = await setup();
    await verifyAll(deps);
    await list.setDestination(deps, 'c1', { country: 'CA' });
    await list.addListItem(deps, 'c1', { productName: 'MDH garam masala' }, who);
    await drain(deps);
    expect(await statuses(deps)).toEqual({ 'MDH garam masala': 'limited' });
    await list.setDestination(deps, 'c1', { country: 'AU' });
    expect((await list.getShoppingList(deps, 'c1')).items[0]!.checkState).toBe('PENDING');
    await drain(deps);
    expect(await statuses(deps)).toEqual({ 'MDH garam masala': 'restricted' });
  });

  it('lets the customer correct the category and the quantity', async () => {
    const { deps } = await setup();
    await verifyAll(deps);
    await list.setDestination(deps, 'c1', { country: 'JP' });
    const item = await list.addListItem(deps, 'c1', { productName: 'Lakme lipstick', quantity: 10 }, who);
    await drain(deps);
    expect(await statuses(deps)).toEqual({ 'Lakme lipstick': 'limited' });
    await list.updateListItem(deps, 'c1', item.id, { quantity: 30 });
    await drain(deps);
    const after = (await list.getShoppingList(deps, 'c1')).items[0]!;
    expect(after.check?.result.rules.import[0]?.quantityExceeded).toEqual({ limit: 24, unit: 'pieces per item', quantity: 30 });
    await list.updateListItem(deps, 'c1', item.id, { categoryOverride: 'books' });
    await drain(deps);
    expect((await list.getShoppingList(deps, 'c1')).items[0]).toMatchObject({ categoryOverride: 'books', quantity: 30, check: { result: { status: 'allowed', categoryBasis: 'CUSTOMER' } } });
    await expect(list.updateListItem(deps, 'c1', item.id, { categoryOverride: 'nope' })).rejects.toMatchObject({ statusCode: 400 });
  });

  it('marks items stale and re-checks them when a rule is edited or verified', async () => {
    const { deps } = await setup();
    await list.setDestination(deps, 'c1', { country: 'CA' });
    await list.addListItem(deps, 'c1', { productName: 'Patanjali cow ghee 1L' }, who);
    await list.addListItem(deps, 'c1', { productName: 'Malayalam novel book' }, who);
    await drain(deps);
    expect(await statuses(deps)).toEqual({ 'Patanjali cow ghee 1L': 'needs_review', 'Malayalam novel book': 'needs_review' });

    await verify(deps, 'import.CA.dairy_ghee'); // affects only the ghee item
    const marked = (await list.getShoppingList(deps, 'c1')).items;
    expect(marked.find((i) => i.productName.startsWith('Patanjali'))).toMatchObject({ stale: true, checkState: 'PENDING' });
    expect(marked.find((i) => i.productName.startsWith('Malayalam'))).toMatchObject({ stale: false, checkState: 'DONE' });
    await drain(deps);
    expect((await list.getShoppingList(deps, 'c1')).items.find((i) => i.productName.startsWith('Patanjali'))).toMatchObject({ stale: false, checkState: 'DONE' });
    // A verified prohibition outranks the still-unverified carrier rule (strictest wins).
    expect(await statuses(deps)).toMatchObject({ 'Patanjali cow ghee 1L': 'prohibited', 'Malayalam novel book': 'needs_review' });

    await verify(deps, 'carrier.ALL.dairy_ghee');
    const rule = await deps.repos.shipRules.getOrThrow('import.CA.dairy_ghee');
    await admin.updateRule(deps, rule.id, { ...rule, status: 'limited', expectedVersion: rule.version }, ADMIN);
    await drain(deps);
    const ghee = (await list.getShoppingList(deps, 'c1')).items.find((i) => i.productName.startsWith('Patanjali'))!;
    expect(ghee).toMatchObject({ stale: false, check: { result: { status: 'limited' } } });
    expect(ghee.check?.result.ruleRefs).toContainEqual({ id: 'import.CA.dairy_ghee', version: rule.version + 1 });
  });

  it('"Check all items" queues every unrequested item', async () => {
    const { deps } = await setup();
    await list.setDestination(deps, 'c1', { country: 'JP' });
    await list.addListItem(deps, 'c1', { productName: 'Malayalam novel book' }, who);
    await drain(deps);
    expect(await list.checkAllItems(deps, 'c1')).toEqual({ queued: 1 });
    await drain(deps);
    expect(await statuses(deps)).toEqual({ 'Malayalam novel book': 'needs_review' });
  });

  it('warns about ❌ items before requesting, never drops them, and queues ❓ items for staff', async () => {
    const { deps } = await setup();
    await list.setDestination(deps, 'c1', { country: 'CA' });
    await verify(deps, 'import.CA.dairy_ghee', 'carrier.ALL.dairy_ghee');
    const ghee = await list.addListItem(deps, 'c1', { productName: 'Patanjali cow ghee 1L' }, who);
    const book = await list.addListItem(deps, 'c1', { productName: 'Malayalam novel book' }, who);
    await drain(deps);
    const actor = { type: 'CUSTOMER' as const, id: 'c1' };
    await expect(list.requestListItems(deps, 'c1', { itemIds: [ghee.id, book.id] }, actor)).rejects.toMatchObject({ statusCode: 409, code: 'SHIP_CHECK_CONFIRM', details: [expect.objectContaining({ path: ghee.id })] });
    const { request } = await list.requestListItems(deps, 'c1', { itemIds: [ghee.id, book.id], acknowledgeNotShippable: true }, actor);
    expect(request.items.map((i) => i.productName)).toEqual(['Patanjali cow ghee 1L', 'Malayalam novel book']);
    expect(request.items[0]!.shipCheck).toMatchObject({ category: 'dairy_ghee', status: 'prohibited' });
    const items = (await list.getShoppingList(deps, 'c1')).items;
    expect(items.every((i) => i.requestedIn?.requestNumber === request.requestNumber)).toBe(true);

    const queue = await list.listFlaggedItems(deps, { queue: true });
    expect(queue.map((i) => i.productName)).toEqual(['Malayalam novel book']); // ❓ (book rule unverified)
    expect(queue[0]!.customer).toMatchObject({ email: 'c1@example.com' });
    await list.reviewListItem(deps, book.id, { result: 'allowed', note: 'Books are fine' }, ADMIN);
    expect(await list.listFlaggedItems(deps, { queue: true })).toEqual([]);
  });

  it('lets admins filter flagged items by status and destination', async () => {
    const { deps } = await setup();
    await customer(deps, 'c2', 'AU');
    await verifyAll(deps);
    await list.setDestination(deps, 'c1', { country: 'CA' });
    await list.setDestination(deps, 'c2', { country: 'AU' });
    await list.addListItem(deps, 'c1', { productName: 'Patanjali cow ghee 1L' }, who);
    await list.addListItem(deps, 'c2', { productName: 'MDH garam masala' }, [{ kind: 'customer', userId: 'c2' }]);
    await list.addListItem(deps, 'c2', { productName: 'Malayalam novel book' }, [{ kind: 'customer', userId: 'c2' }]);
    await drain(deps);
    const names = (items: ShoppingListItem[]) => items.map((i) => i.productName).sort();
    expect(names(await list.listFlaggedItems(deps, {}))).toEqual(['MDH garam masala', 'Patanjali cow ghee 1L']); // allowed items are not flagged
    expect(names(await list.listFlaggedItems(deps, { status: 'restricted' }))).toEqual(['MDH garam masala']);
    expect(names(await list.listFlaggedItems(deps, { destination: 'CA' }))).toEqual(['Patanjali cow ghee 1L']);
  });
});

describe('admin', () => {
  it('validates rules and keeps their key fixed', async () => {
    const { deps } = await seeded();
    const base = { ruleType: 'import', country: 'JP', category: 'tea', status: 'allowed', customerExplanation: 'Tea is fine.', researchConfidence: 'low', verified: false };
    await expect(admin.createRule(deps, { ...base, ruleType: 'export' }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
    await expect(admin.createRule(deps, { ...base, ruleType: 'carrier' }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
    await expect(admin.createRule(deps, { ...base, category: 'nope' }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
    const rule = await admin.createRule(deps, base, ADMIN);
    expect(rule.id).toBe('import.JP.tea');
    await expect(admin.createRule(deps, base, ADMIN)).rejects.toMatchObject({ statusCode: 409 });
    await expect(admin.updateRule(deps, rule.id, { ...base, country: 'US', expectedVersion: 1 }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
    await expect(admin.updateRule(deps, rule.id, { ...base, expectedVersion: 7 }, ADMIN)).rejects.toMatchObject({ statusCode: 409 });
  });

  it('"Mark verified" records who and when', async () => {
    const { deps } = await seeded();
    await verify(deps, 'import.JP.cosmetics');
    expect(await deps.repos.shipRules.getOrThrow('import.JP.cosmetics')).toMatchObject({ verified: true, verifiedBy: 'admin@test', lastVerifiedDate: '2026-09-01' });
    expect((await deps.repos.audit.forEntity('SHIPCHECK_RULE', 'import.JP.cosmetics')).map((a) => a.action)).toContain('ship_rule.verified');
  });

  it('lists rules to verify (low research confidence first) and rules due for re-verification', async () => {
    const { deps, advance } = await seeded();
    const toVerify = await admin.rulesToVerify(deps);
    expect(toVerify).toHaveLength(119); // the two battery carrier rules are already verified
    expect(toVerify[0]!.researchConfidence).toBe('low');
    expect(toVerify.at(-1)!.researchConfidence).toBe('high');
    await verify(deps, 'import.JP.cosmetics');
    expect(await admin.rulesToReverify(deps)).toEqual([]);
    advance(200);
    expect((await admin.rulesToReverify(deps)).map((r) => r.id)).toEqual(['import.JP.cosmetics']);
  });

  it('exports and imports JSON in the seed file’s shape for bulk edits', async () => {
    const { deps } = await seeded();
    const file = await admin.exportDataset(deps) as ShipCheckDataset;
    expect(file.rules).toHaveLength(121);
    expect(Object.keys(file.meta.destinations)).toContain('EU');
    const edited = structuredClone(file);
    const cosmetics = edited.rules.find((r) => r.rule_type === 'import' && r.country === 'JP' && r.category === 'cosmetics')!;
    cosmetics.customer_explanation = 'Bulk-edited';
    cosmetics.verified = true;
    edited.rules.push({ ...cosmetics, country: 'US', category: 'sandalwood', customer_explanation: 'New', verified: false });
    const res = await admin.importDataset(deps, edited, 'merge', ADMIN);
    expect(res.rules).toEqual({ added: 1, updated: 1, unchanged: 120 });
    expect(await deps.repos.shipRules.getOrThrow('import.JP.cosmetics')).toMatchObject({ customerExplanation: 'Bulk-edited', verified: true, version: 2 });
    await expect(admin.importDataset(deps, { rules: 'nope' }, 'merge', ADMIN)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('won’t delete a category that rules still use', async () => {
    const { deps } = await seeded();
    await expect(admin.deleteCategory(deps, 'dairy_ghee', ADMIN)).rejects.toMatchObject({ statusCode: 400 });
  });

  it('summarises searches and the most common ❓ categories', async () => {
    const { deps } = await seeded();
    await classify(deps, 'power bank for raj@example.com call +91 98765 43210', 'US');
    await classify(deps, 'MDH garam masala', 'US');
    await classify(deps, 'MDH garam masala', 'US');
    const log = await shipCheck.searchLogSummary(deps);
    expect(JSON.stringify(log)).not.toContain('raj@example.com');
    expect(JSON.stringify(log)).not.toContain('98765');
    expect(log.topProducts[0]).toMatchObject({ product: 'MDH garam masala', count: 2, category: 'spices', status: 'needs_review' });
    expect(log.topReviewCategories[0]).toMatchObject({ category: 'spices', destination: 'US', count: 2 });
  });
});

describe('shipment requests and other checks', () => {
  it('warns about ❌ locker items before a shipment is confirmed', async () => {
    const { deps } = await seeded();
    await verifyAll(deps);
    const profile = await customer(deps, 'c1', 'JP');
    const { createAddress } = await import('../services/profile');
    const address = await createAddress(deps, 'c1', { type: 'SHIPPING', name: 'C One', line1: '1 Street', city: 'Tokyo', postalCode: '106-0032', country: 'JP', phone: '+81 90 0000 0000', isDefault: true });
    const { receivePackage } = await import('../services/locker');
    const pkg = await receivePackage(deps, { lockerId: profile.lockerId, noPhotosReason: 'test fixture', productName: 'Power bank', weightGrams: 400 }, ADMIN);
    const stored = await deps.repos.items.getOrThrow(pkg.id);
    await deps.repos.items.save({ ...stored, status: 'STORED', shipCheck: { category: 'electronics_battery', categoryName: 'Electronics', confidence: 'high', destination: 'JP', status: 'restricted', checkedAt: '', source: 'AUTO' } });
    const { estimateSelection, requestConsolidation } = await import('../services/shipments');
    const est = await estimateSelection(deps, 'c1', { itemIds: [pkg.id] });
    expect(est.restrictions[0]!.warningKeys).toContain('restriction.warning.SHIP_CHECK_NOT_SHIPPABLE');
    expect(await requestConsolidation(deps, 'c1', { itemIds: [pkg.id], addressId: address.id }, { type: 'CUSTOMER', id: 'c1' })).toMatchObject({ requiresAcknowledgement: true, notShippable: [expect.objectContaining({ id: pkg.id, status: 'restricted' })] });
  });

  it('expected packages and shopping-request forms still get a summary check', async () => {
    const { deps } = await seeded();
    await verifyAll(deps);
    await customer(deps, 'c1', 'JP');
    const locker = await import('../services/locker');
    const input = { seller: 'Amazon', productDescription: 'Power bank 20000mAh', packageCount: 1 };
    await expect(locker.registerExpectedPackage(deps, 'c1', input, { type: 'CUSTOMER', id: 'c1' })).rejects.toMatchObject({ code: 'SHIP_CHECK_CONFIRM' });
    const pkg = await locker.registerExpectedPackage(deps, 'c1', { ...input, acknowledgeShipCheck: true }, { type: 'CUSTOMER', id: 'c1' });
    expect(pkg.shipCheck).toMatchObject({ category: 'power_banks', status: 'restricted', destination: 'JP', source: 'AUTO' });
    const reviewed = await locker.adminReviewLockerItemCheck(deps, pkg.id, { status: 'OVERRIDDEN', result: 'limited', note: 'Battery inside device' }, ADMIN);
    expect(reviewed.shipCheck?.review).toMatchObject({ status: 'OVERRIDDEN', result: 'limited' });
  });
});

describe('HTTP routes', () => {
  function apis() {
    const t = testDeps();
    const get = () => t.deps;
    return {
      ...t,
      publicApi: createHttpHandler({ name: 'p', router: publicRouter(get), resolveAuth: resolveAnonymous }),
      customerApi: createHttpHandler({ name: 'c', router: customerRouter(get), resolveAuth: resolveCustomerAuth }),
      adminApi: createHttpHandler({ name: 'a', router: adminRouter(get), resolveAuth: resolveAdminAuth }),
    };
  }
  const staff = (groups: string[]) => ({ claims: { sub: 'a1', email: 'a1@example.com', 'cognito:groups': groups } });

  it('public options, classify and check work without sign-in', async () => {
    const { deps, publicApi } = apis();
    await admin.loadStarterDataset(deps, ADMIN);
    expect(JSON.parse((await publicApi(event('GET', '/public/ship-check/options'))).body).countries.length).toBe(28);
    const res = await publicApi(event('POST', '/public/ship-check/classify', { body: { query: 'Khus khus 200g', destination: 'ae', quantity: 1 } }));
    expect(JSON.parse(res.body)).toMatchObject({ status: 'OK', classification: { hsCode: '120791', category: 'poppy_seeds' }, result: { destination: 'AE' } });
  });

  it('customers manage their list and destination', async () => {
    const { deps, customerApi } = apis();
    await admin.loadStarterDataset(deps, ADMIN);
    await customer(deps, 'u1', 'JP');
    const claims = { claims: { sub: 'u1', email: 'u1@example.com' } };
    expect((await customerApi(event('PUT', '/me/ship-check/destination', { ...claims, body: { country: 'FR' } }))).statusCode).toBe(200);
    const added = await customerApi(event('POST', '/me/shopping-list/items', { ...claims, body: { productName: 'Patanjali cow ghee 1L', quantity: 1 } }));
    expect(added.statusCode).toBe(201);
    await drain(deps);
    const listed = JSON.parse((await customerApi(event('GET', '/me/shopping-list', claims))).body);
    expect(listed).toMatchObject({ destination: 'FR', summary: { total: 1 }, items: [{ checkState: 'DONE', check: { result: { rules: { import: [{ country: 'EU' }] } } } }] });
  });

  it('only staff with the right permissions can manage rules and review items', async () => {
    const { deps, adminApi } = apis();
    expect((await adminApi(event('POST', '/admin/ship-check/load-starter', staff(['FINANCE'])))).statusCode).toBe(403);
    expect((await adminApi(event('POST', '/admin/ship-check/load-starter', staff(['CONTENT_MANAGER'])))).statusCode).toBe(200);
    const data = JSON.parse((await adminApi(event('GET', '/admin/ship-check/data', staff(['OPERATIONS'])))).body);
    expect(data.rules.find((r: { id: string }) => r.id === 'import.US.dairy_ghee').internalNotes).toContain('APHIS'); // admins see notes
    expect((await adminApi(event('GET', '/admin/ship-check/items', staff(['SHOPPING_AGENT'])))).statusCode).toBe(200);
    expect((await adminApi(event('GET', '/admin/ship-check/export', staff(['SHOPPING_AGENT'])))).statusCode).toBe(403);
    void deps;
  });
});
