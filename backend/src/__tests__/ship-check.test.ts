import type Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it } from 'vitest';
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
import { ADMIN, customer, event, testDeps } from './helpers';

const ip = (n = 1) => ({ kind: 'ip' as const, ip: `203.0.113.${n}` });
const classify = (deps: Deps, query: string, who = ip()) => shipCheck.classifyProduct(deps, { query, destination: 'JP' }, who);

async function withRules() {
  const t = testDeps();
  await shipCheck.loadStarterRules(t.deps, ADMIN);
  return t;
}

/** Marks every starter rule covering an HS code as verified (as an admin would). */
async function verifyRulesFor(deps: Deps, hsCode: string) {
  for (const r of await shipCheck.listRules(deps)) {
    if (!hsCode.startsWith(r.hsPrefix)) continue;
    await shipCheck.updateRule(deps, r.id, { ...r, verified: true, lastVerifiedDate: '2026-10-25', expectedVersion: r.version }, ADMIN);
  }
}

describe('classify and check', () => {
  it('suggests a category and shows "needs review" while rules are unverified', async () => {
    const { deps } = await withRules();
    for (const [query, hs] of [['Patanjali cow ghee 1L', '040590'], ['Himalaya neem face wash', '340130'], ['MDH garam masala', '091091'], ['basmati rice 5kg', '100630'], ['power bank 20000mAh', '850760']]) {
      const res = await classify(deps, query!);
      expect(res).toMatchObject({ status: 'OK', source: 'TEXT', productLabel: query, classification: { hsCode: hs, confidence: 'high' }, result: { verdict: 'NEEDS_REVIEW', reviewReasons: ['UNVERIFIED_RULE'] } });
    }
  });

  it('gives a real result once the rules are verified, and rule edits apply immediately', async () => {
    const { deps } = await withRules();
    await verifyRulesFor(deps, '850760');
    expect(await classify(deps, 'power bank 20000mAh')).toMatchObject({ result: { verdict: 'PROHIBITED' } });

    await verifyRulesFor(deps, '040590');
    const ghee = await classify(deps, 'Patanjali cow ghee 1L');
    expect(ghee).toMatchObject({ result: { verdict: 'LIMITED' } }); // import allowed (ghee is exempt), carrier: sealed container
    if (ghee.status !== 'OK') throw new Error('expected a result');
    expect(ghee.result.parts.find((p) => p.ruleType === 'IMPORT')).toMatchObject({ verdict: 'ALLOWED', matchedPrefix: '040590' });
    expect(ghee.result.parts.find((p) => p.ruleType === 'CARRIER')?.explanation).toContain('leak-proof');

    const importRule = (await shipCheck.listRules(deps)).find((r) => r.ruleType === 'IMPORT' && r.hsPrefix === '040590')!;
    await shipCheck.updateRule(deps, importRule.id, { ...importRule, status: 'PROHIBITED', expectedVersion: importRule.version }, ADMIN);
    expect(await classify(deps, 'Patanjali cow ghee 1L')).toMatchObject({ result: { verdict: 'PROHIBITED' } });
  });

  it('low confidence and unknown products need review', async () => {
    const { deps } = await withRules();
    expect(await classify(deps, 'gift for my mother')).toMatchObject({ status: 'OK', classification: { confidence: 'low' }, result: { verdict: 'NEEDS_REVIEW', reviewReasons: expect.arrayContaining(['LOW_CONFIDENCE']) } });
  });

  it('a picked alternative is checked against the rules without an AI call', async () => {
    const { deps } = await withRules();
    await verifyRulesFor(deps, '620442');
    expect(await shipCheck.checkHsCode(deps, { hsCode: '6204.42', destination: 'JP', productLabel: 'Cotton dress' })).toMatchObject({ result: { verdict: 'ALLOWED', confidence: 'medium' } });
    await expect(shipCheck.checkHsCode(deps, { hsCode: '620442', destination: 'JP', confidence: 'high' })).rejects.toMatchObject({ statusCode: 400 });
    await expect(shipCheck.checkHsCode(deps, { hsCode: '6204', destination: 'JP' })).rejects.toMatchObject({ statusCode: 400 });
  });

  it('rejects destinations that are not set up', async () => {
    const { deps } = await withRules();
    await expect(shipCheck.classifyProduct(deps, { query: 'ghee', destination: 'US' }, ip())).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe('product links', () => {
  it('uses the page title for a known shop, and asks for the product name otherwise', async () => {
    const { deps } = await withRules();
    expect(await classify(deps, 'https://www.amazon.in/Patanjali-Cow-Ghee-1L/dp/B00')).toMatchObject({ status: 'OK', source: 'URL', productLabel: 'Patanjali Cow Ghee 1L', classification: { hsCode: '040590' } });
    expect(await classify(deps, 'https://www.amazon.in/dp/B00XYZ')).toEqual({ status: 'NEED_PRODUCT_NAME' }); // blocked / unreadable
    expect(await classify(deps, 'https://evil.example/Patanjali-Cow-Ghee')).toEqual({ status: 'NEED_PRODUCT_NAME' }); // not a known shop
    expect(await classify(deps, 'https://www.amazon.in/dp/B00XYZ power bank')).toMatchObject({ status: 'OK', source: 'TEXT', classification: { hsCode: '850760' } });
  });

  it('only fetches known shops over HTTPS, re-checks redirects and refuses private addresses', async () => {
    const domains = ['amazon.in', 'amzn.in'];
    expect(allowedDomainOf(new URL('https://www.amazon.in/x'), domains)).toBe('amazon.in');
    expect(allowedDomainOf(new URL('http://www.amazon.in/x'), domains)).toBeUndefined();
    expect(allowedDomainOf(new URL('https://amazon.in.evil.com/x'), domains)).toBeUndefined();
    expect(allowedDomainOf(new URL('https://www.amazon.in:8443/x'), domains)).toBeUndefined();
    expect(allowedDomainOf(new URL('https://user:pw@amazon.in/x'), domains)).toBeUndefined();
    expect(['10.0.0.1', '127.0.0.1', '169.254.169.254', '192.168.1.1', '172.20.0.1', '100.64.0.1', '::1', 'fd00::1', '::ffff:10.0.0.1'].every(isPrivateAddress)).toBe(true);
    expect(isPrivateAddress('52.95.120.1')).toBe(false);

    const page = '<html><head><title>Ignored</title><meta property="og:title" content="Patanjali Cow&#39;s Ghee 1 L"><meta name="description" content="Pure &amp; natural"></head></html>';
    const fetched: string[] = [];
    const fakeFetch = (routes: Record<string, Response | (() => Response)>) => (async (u: URL | string) => {
      fetched.push(String(u));
      const r = routes[String(u)];
      return typeof r === 'function' ? r() : (r ?? new Response('nope', { status: 404 }));
    }) as typeof fetch;
    const html = () => new Response(page, { headers: { 'content-type': 'text/html; charset=utf-8' } });
    const publicDns = async () => ['52.95.120.1'];

    const ok = new HttpProductPageReader(fakeFetch({ 'https://amzn.in/d/abc': new Response(null, { status: 301, headers: { location: 'https://www.amazon.in/dp/B00' } }), 'https://www.amazon.in/dp/B00': html }), publicDns);
    expect(await ok.read('https://amzn.in/d/abc', domains)).toEqual({ title: 'Patanjali Cow\'s Ghee 1 L', description: 'Pure & natural', domain: 'amazon.in' });

    const offsite = new HttpProductPageReader(fakeFetch({ 'https://amzn.in/d/abc': new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data/' } }) }), publicDns);
    expect(await offsite.read('https://amzn.in/d/abc', domains)).toBeNull();
    expect(fetched).not.toContain('http://169.254.169.254/latest/meta-data/');

    const privateDns = new HttpProductPageReader(fakeFetch({ 'https://www.amazon.in/dp/B00': html }), async () => ['10.1.2.3']);
    expect(await privateDns.read('https://www.amazon.in/dp/B00', domains)).toBeNull();

    const blocked = new HttpProductPageReader(fakeFetch({ 'https://www.amazon.in/dp/B00': new Response('<title>Robot Check</title>', { headers: { 'content-type': 'text/html' } }) }), publicDns);
    expect(await blocked.read('https://www.amazon.in/dp/B00', domains)).toBeNull();
  });

  it('extracts titles and descriptions from HTML', () => {
    expect(extractProductInfo('<title> MDH Garam &amp; Masala </title><meta content="Spice blend" name="description">')).toEqual({ title: 'MDH Garam & Masala', description: 'Spice blend' });
  });
});

describe('cost controls', () => {
  it('rate-limits each visitor', async () => {
    const { deps } = await withRules();
    for (let i = 0; i < 20; i++) await classify(deps, 'MDH garam masala', ip(7));
    await expect(classify(deps, 'MDH garam masala', ip(7))).rejects.toMatchObject({ statusCode: 429, code: 'RATE_LIMITED' });
    expect(await classify(deps, 'MDH garam masala', ip(8))).toMatchObject({ status: 'OK' }); // other visitors unaffected
  });

  it('caches classifications and stops calling the AI after the daily limit', async () => {
    const { deps } = await withRules();
    let calls = 0;
    const counting: HsClassifier = { name: 'counting', classify: async (i) => { calls++; return new KeywordHsClassifier().classify(i); } };
    deps.hsClassifier = counting;
    const config = await deps.repos.config.get();
    await updateConfig(deps, { expectedVersion: config.version, shipCheck: { ...config.shipCheck, dailyClassificationLimit: 1 } }, ADMIN);

    expect(await classify(deps, 'Patanjali cow ghee 1L')).toMatchObject({ status: 'OK' });
    expect(await classify(deps, '  patanjali COW ghee 1l ')).toMatchObject({ status: 'OK' }); // cached
    expect(calls).toBe(1);
    expect(await classify(deps, 'power bank')).toEqual({ status: 'UNAVAILABLE', reason: 'DAILY_LIMIT' });
    expect(calls).toBe(1);
  });

  it('reports the AI being down as "unavailable", not as an error', async () => {
    const { deps } = await withRules();
    deps.hsClassifier = { name: 'down', classify: async () => { throw new ClassifierUnavailableError('API_ERROR'); } };
    expect(await classify(deps, 'power bank')).toEqual({ status: 'UNAVAILABLE', reason: 'API_ERROR' });
  });
});

describe('Anthropic classifier', () => {
  const fake = (response: unknown) => () => ({ beta: { messages: { parse: async () => { if (response instanceof Error) throw response; return response; } } } }) as unknown as Anthropic;
  const key = async () => 'sk-ant-test-key-123';

  it('returns sanitised structured output', async () => {
    const c = new AnthropicHsClassifier(key, 'claude-sonnet-5-5', fake({
      stop_reason: 'end_turn',
      parsed_output: { hs_code: '0405.90', description: 'Ghee', confidence: 'high', alternatives: [{ hs_code: '040510', description: 'Butter' }, { hs_code: '040590', description: 'dup' }, { hs_code: 'x', description: 'bad' }, { hs_code: '150790', description: 'Oil' }, { hs_code: '150100', description: 'Lard' }] },
    }));
    expect(await c.classify({ productText: 'ghee', destination: 'JP' })).toEqual({
      hsCode: '040590', description: 'Ghee', confidence: 'high', alternatives: [{ hsCode: '040510', description: 'Butter' }, { hsCode: '150790', description: 'Oil' }],
    });
    expect(c.name).toBe('anthropic:claude-sonnet-5-5');
  });

  it('turns refusals, bad output, API errors and a missing key into "unavailable"', async () => {
    await expect(new AnthropicHsClassifier(key, 'm', fake({ stop_reason: 'refusal', parsed_output: null })).classify({ productText: 'x', destination: 'JP' })).rejects.toMatchObject({ reason: 'NO_RESULT' });
    await expect(new AnthropicHsClassifier(key, 'm', fake(new Error('boom'))).classify({ productText: 'x', destination: 'JP' })).rejects.toMatchObject({ reason: 'API_ERROR' });
    await expect(new AnthropicHsClassifier(async () => null, 'm', fake({})).classify({ productText: 'x', destination: 'JP' })).rejects.toMatchObject({ reason: 'NOT_CONFIGURED' });
    expect(() => sanitizeClassification({ hsCode: '12', description: 'x', confidence: 'high', alternatives: [] })).toThrow(ClassifierUnavailableError);
  });
});

describe('search log', () => {
  it('stores no personal data and summarises what people ask about', async () => {
    const { deps } = await withRules();
    await classify(deps, 'power bank for raj@example.com call +91 98765 43210');
    await classify(deps, 'power bank 20000mAh');
    await classify(deps, 'power bank 20000mAh');
    await classify(deps, 'gift for my mother');
    await classify(deps, 'https://www.amazon.in/dp/B00XYZ');
    const log = await shipCheck.searchLogSummary(deps);
    const text = JSON.stringify(log);
    expect(text).not.toContain('raj@example.com');
    expect(text).not.toContain('98765');
    expect(text).not.toContain('203.0.113');
    expect(log).toMatchObject({ total: 5, needProductName: 1, byVerdict: { NEEDS_REVIEW: 4 } });
    expect(log.topProducts[0]).toMatchObject({ product: 'power bank 20000mAh', count: 2, hsCode: '850760' });
    expect(log.topHsCodes[0]).toMatchObject({ hsCode: '850760', count: 3 });
    expect(log.missingRules).toEqual([expect.objectContaining({ hsCode: '970600', example: 'gift for my mother' })]);
  });

  it('anonymises product text', () => {
    expect(shipCheck.anonymiseProductText('a@b.co 9876543210 https://shop.in/p?id=123&ref=me ok')).toBe('[email] [number] https://shop.in/p ok');
  });
});

describe('admin rules', () => {
  const base = { hsPrefix: '0902', country: 'JP', ruleType: 'IMPORT', status: 'ALLOWED', label: 'Tea', explanation: 'Tea is fine.', verified: false };

  it('validates rules', async () => {
    const { deps } = testDeps();
    await expect(shipCheck.createRule(deps, { ...base, hsPrefix: '090' }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
    await expect(shipCheck.createRule(deps, { ...base, ruleType: 'EXPORT' }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
    await expect(shipCheck.createRule(deps, { ...base, country: '*' }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
    await expect(shipCheck.createRule(deps, { ...base, verified: true }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
    const rule = await shipCheck.createRule(deps, { ...base, ruleType: 'CARRIER', country: '*', sourceUrl: '' }, ADMIN);
    expect(rule).toMatchObject({ ruleType: 'CARRIER', country: '*', sourceUrl: undefined });
  });

  it('protects against overwriting someone else’s edit, can clear fields, and is audited', async () => {
    const { deps } = testDeps();
    const rule = await shipCheck.createRule(deps, { ...base, internalNotes: 'check MHLW' }, ADMIN);
    const saved = await shipCheck.updateRule(deps, rule.id, { ...base, expectedVersion: 1 }, ADMIN);
    expect(saved.internalNotes).toBeUndefined();
    await expect(shipCheck.updateRule(deps, rule.id, { ...base, expectedVersion: 1 }, ADMIN)).rejects.toMatchObject({ statusCode: 409 });
    await shipCheck.deleteRule(deps, rule.id, ADMIN);
    expect(await shipCheck.listRules(deps)).toEqual([]);
    // Same mocked timestamp for all three, so compare without relying on order.
    expect((await deps.repos.audit.forEntity('SHIP_RULE', rule.id)).map((a) => a.action).sort()).toEqual(['ship_rule.created', 'ship_rule.deleted', 'ship_rule.updated']);
  });

  it('loads starter rules once, without overwriting edits', async () => {
    const { deps } = testDeps();
    const first = await shipCheck.loadStarterRules(deps, ADMIN);
    expect(first.added).toBeGreaterThan(50);
    expect(await shipCheck.loadStarterRules(deps, ADMIN)).toEqual({ added: 0, updated: 0, skipped: first.added });
  });

  it('refreshes untouched starter rules with newer research, but never edited or verified ones', async () => {
    const { deps, advance } = testDeps();
    await shipCheck.loadStarterRules(deps, ADMIN);
    const rules = await shipCheck.listRules(deps);
    const pick = (type: string, prefix: string) => rules.find((r) => r.ruleType === type && r.hsPrefix === prefix)!;
    // Simulate an older draft: same seed key, different text, never touched by a person.
    const stale = pick('EXPORT', '1006');
    await deps.repos.shipRules.save({ ...stale, status: 'LIMITED', explanation: 'old draft', seededAt: '2026-10-01T00:00:00.000Z' }, '2026-10-01T00:00:00.000Z');
    const edited = pick('IMPORT', '1006');
    await deps.repos.shipRules.save({ ...edited, explanation: 'old draft', seededAt: '2026-10-01T00:00:00.000Z' }, '2026-10-01T00:00:00.000Z');
    const editedNow = (await shipCheck.listRules(deps)).find((r) => r.id === edited.id)!;
    advance(1);
    await shipCheck.updateRule(deps, edited.id, { ...editedNow, explanation: 'our own wording', expectedVersion: editedNow.version }, ADMIN);
    const verified = pick('CARRIER', '8507');
    await shipCheck.updateRule(deps, verified.id, { ...verified, explanation: 'checked', verified: true, lastVerifiedDate: '2026-10-25', expectedVersion: verified.version }, ADMIN);

    expect(await shipCheck.loadStarterRules(deps, ADMIN)).toMatchObject({ added: 0, updated: 1 });
    const after = await shipCheck.listRules(deps);
    expect(after.find((r) => r.id === stale.id)).toMatchObject({ status: 'ALLOWED', explanation: expect.stringContaining('currently be exported') });
    expect(after.find((r) => r.id === edited.id)?.explanation).toBe('our own wording');
    expect(after.find((r) => r.id === verified.id)?.explanation).toBe('checked');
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

  it('public classify works without sign-in and exposes no internal notes', async () => {
    const { deps, publicApi } = apis();
    await shipCheck.loadStarterRules(deps, ADMIN);
    const res = await publicApi(event('POST', '/public/ship-check/classify', { body: { query: 'power bank', destination: 'jp' } }));
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ status: 'OK', classification: { hsCode: '850760' } });
    expect(res.body).not.toContain('UN3480'); // internal note text
    const config = JSON.parse((await publicApi(event('GET', '/public/config'))).body);
    expect(config.shipCheck).toEqual({ destinations: ['JP'], whatsappNumber: '917306813737' });
  });

  it('customers are checked against their own destination', async () => {
    const { deps, customerApi } = apis();
    await shipCheck.loadStarterRules(deps, ADMIN);
    await customer(deps, 'u-jp', 'JP');
    await customer(deps, 'u-gb', 'GB', 'GBP');
    const claims = (sub: string) => ({ sub, email: `${sub}@example.com` });
    const jp = await customerApi(event('POST', '/me/ship-check/classify', { claims: claims('u-jp'), body: { query: 'ghee', destination: 'GB' }, query: { context: 'shopping' } }));
    expect(JSON.parse(jp.body)).toMatchObject({ result: { destination: 'JP' } });
    expect((await customerApi(event('POST', '/me/ship-check/classify', { claims: claims('u-gb'), body: { query: 'ghee' } }))).statusCode).toBe(400);
    expect(JSON.parse((await customerApi(event('GET', '/me/ship-check/destination', { claims: claims('u-gb') }))).body)).toEqual({ destination: null });
    expect((await deps.repos.shipCheckLog.since('2000'))[0]).toMatchObject({ channel: 'SHOPPING_REQUEST' });
  });

  it('only staff with the ship-check permission can manage rules', async () => {
    const { adminApi } = apis();
    const staff = (groups: string[]) => ({ claims: { sub: 'a1', email: 'a1@example.com', 'cognito:groups': groups } });
    expect((await adminApi(event('GET', '/admin/ship-check/rules', staff(['FINANCE'])))).statusCode).toBe(403);
    expect((await adminApi(event('GET', '/admin/ship-check/rules', staff(['CONTENT_MANAGER'])))).statusCode).toBe(200);
    const loaded = await adminApi(event('POST', '/admin/ship-check/rules/load-starter', staff(['OPERATIONS'])));
    expect(JSON.parse(loaded.body).added).toBeGreaterThan(50);
    const preview = await adminApi(event('POST', '/admin/ship-check/test', { ...staff(['OPERATIONS']), body: { hsCode: '850760', destination: 'JP' } }));
    expect(JSON.parse(preview.body)).toMatchObject({ result: { verdict: 'NEEDS_REVIEW' } });
  });
});

describe('shopping requests and expected packages', () => {
  async function setup() {
    const t = await withRules();
    await verifyRulesFor(t.deps, '850760'); // power bank → not allowed
    await customer(t.deps, 'c-jp', 'JP');
    await customer(t.deps, 'c-gb', 'GB', 'GBP');
    return t;
  }
  const actor = (id: string) => ({ type: 'CUSTOMER' as const, id });
  const item = (productName: string, extra: Record<string, unknown> = {}) => ({ productName, quantity: 1, ...extra });

  it('checks every item: the customer’s chosen category, else automatically', async () => {
    const { deps } = await setup();
    const { createShoppingRequest } = await import('../services/shopping');
    const r = await createShoppingRequest(deps, 'c-jp', {
      items: [item('Patanjali cow ghee 1L'), item('Cotton dress', { shipCheck: { hsCode: '620442', category: 'Women’s cotton dress', confidence: 'medium', verdict: 'ALLOWED' } })],
    }, actor('c-jp'));
    expect(r.items[0]!.shipCheck).toMatchObject({ hsCode: '040590', source: 'AUTO', verdict: 'NEEDS_REVIEW', destination: 'JP' });
    // The verdict is recomputed from the rules — a client-sent verdict is ignored.
    expect(r.items[1]!.shipCheck).toMatchObject({ hsCode: '620442', category: 'Women’s cotton dress', source: 'CUSTOMER', verdict: 'NEEDS_REVIEW' });
    expect((await deps.repos.shipCheckLog.since('2000')).map((e) => e.channel)).toEqual(['SHOPPING_REQUEST']);
  });

  it('asks the customer to confirm items that are not allowed', async () => {
    const { deps } = await setup();
    const { createShoppingRequest } = await import('../services/shopping');
    const input = { items: [item('Books'), item('Power bank 20000mAh')] };
    await expect(createShoppingRequest(deps, 'c-jp', input, actor('c-jp'))).rejects.toMatchObject({
      statusCode: 409, code: 'SHIP_CHECK_CONFIRM', details: [expect.objectContaining({ path: 'items.1', shipCheck: expect.objectContaining({ hsCode: '850760', verdict: 'PROHIBITED' }) })],
    });
    const r = await createShoppingRequest(deps, 'c-jp', { ...input, acknowledgeShipCheck: true }, actor('c-jp'));
    expect(r.items[1]!.shipCheck?.verdict).toBe('PROHIBITED');
  });

  it('skips the check for destinations that are not set up', async () => {
    const { deps } = await setup();
    const { createShoppingRequest } = await import('../services/shopping');
    const r = await createShoppingRequest(deps, 'c-gb', { items: [item('Power bank')] }, actor('c-gb'));
    expect(r.items[0]!.shipCheck).toBeUndefined();
  });

  it('lets the team re-run, confirm or override a check', async () => {
    const { deps } = await setup();
    const shopping = await import('../services/shopping');
    deps.hsClassifier = { name: 'down', classify: async () => { throw new ClassifierUnavailableError('API_ERROR'); } };
    const r = await shopping.createShoppingRequest(deps, 'c-jp', { items: [item('Nykaa lipstick')] }, actor('c-jp'));
    expect(r.items[0]!.shipCheck).toBeUndefined(); // checker down: left for the team
    await expect(shopping.adminReviewItemCheck(deps, r.id, r.items[0]!.id, { status: 'CONFIRMED' }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });

    deps.hsClassifier = new KeywordHsClassifier();
    const checked = await shopping.adminRecheckItem(deps, r.id, r.items[0]!.id, ADMIN);
    expect(checked.items[0]!.shipCheck).toMatchObject({ source: 'STAFF', verdict: 'NEEDS_REVIEW' });
    await expect(shopping.adminReviewItemCheck(deps, r.id, r.items[0]!.id, { status: 'OVERRIDDEN', verdict: 'LIMITED' }, ADMIN)).rejects.toMatchObject({ statusCode: 400 });
    const reviewed = await shopping.adminReviewItemCheck(deps, r.id, r.items[0]!.id, { status: 'OVERRIDDEN', verdict: 'LIMITED', note: 'Lipstick ok, max 24' }, ADMIN);
    expect(reviewed.items[0]!.shipCheck?.review).toMatchObject({ status: 'OVERRIDDEN', verdict: 'LIMITED', note: 'Lipstick ok, max 24', by: 'admin@test' });
    expect((await deps.repos.audit.forEntity('SHOPPING_REQUEST', r.id)).map((a) => a.action)).toContain('shopping_request.item_check_reviewed');
  });

  it('checks expected packages too', async () => {
    const { deps } = await setup();
    const locker = await import('../services/locker');
    const input = { seller: 'Amazon', productDescription: 'Power bank 20000mAh', packageCount: 1 };
    await expect(locker.registerExpectedPackage(deps, 'c-jp', input, actor('c-jp'))).rejects.toMatchObject({ code: 'SHIP_CHECK_CONFIRM' });
    const pkg = await locker.registerExpectedPackage(deps, 'c-jp', { ...input, acknowledgeShipCheck: true }, actor('c-jp'));
    expect(pkg.shipCheck).toMatchObject({ hsCode: '850760', verdict: 'PROHIBITED', source: 'AUTO' });
    const confirmed = await locker.adminReviewLockerItemCheck(deps, pkg.id, { status: 'CONFIRMED' }, ADMIN);
    expect(confirmed.shipCheck?.review).toMatchObject({ status: 'CONFIRMED', verdict: 'PROHIBITED' });
  });

  it('stops checking items that run past the time budget', async () => {
    const slow = (ms: number) => new Promise<number>((resolve) => setTimeout(() => resolve(ms), ms));
    expect(await shipCheck.withinBudget([5, 500, 5], slow, 100, 3)).toEqual([5, undefined, 5]);
  });
});
