import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SHIP_TOPICS, SHIP_TOPIC_COUNTRIES, SHIP_TOPIC_PRODUCTS, resolveTopicPages, topicDataFromSnapshot } from '@rootslocker/shared';
// @ts-expect-error -- plain ES module run by node before `next build`
import { SEED_FILE, snapshotShipCheck } from '../../../scripts/snapshot-ship-check.mjs';
import { messages } from '@/i18n';
import { formatCheckedDate } from '../ship-topics';
import { topicCopy, topicFaqAnswer, topicVerdictCopy } from '../ship-topic-copy';

const quiet = { warn: () => {} };
const LIVE = { rules: [{ id: 'import.GB.books', version: 2, ruleType: 'import', country: 'GB', category: 'books', status: 'allowed', customerExplanation: 'Books are fine.', verified: true, lastVerifiedDate: '2026-12-01' }], categories: [{ id: 'books', name: 'Books', hsPrefixes: ['49'] }], euMembers: ['IE'], notices: [], whatsappNumber: '911' };
const respond = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const down = async () => { throw new Error('connect ECONNREFUSED'); };

describe('snapshotShipCheck', () => {
  let root: string;
  beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'ship-check-')); });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });
  const saved = async () => JSON.parse(await readFile(join(root, '.ship-check', 'rules.json'), 'utf8'));

  it('saves the live rules from the API', async () => {
    await snapshotShipCheck({ apiUrl: 'https://api.example/', stage: 'production', root, log: quiet, fetchImpl: respond(200, LIVE) });
    const s = await saved();
    expect(s).toMatchObject({ source: 'api', live: { rules: [{ id: 'import.GB.books' }] } });
    expect(resolveTopicPages(topicDataFromSnapshot(s)).published.map((p) => p.topic.slug)).toEqual(['malayalam-books-to-uk']);
  });

  it('falls back to the seed file in local and test builds when the API is not running', async () => {
    for (const stage of ['local', 'test']) {
      await snapshotShipCheck({ apiUrl: 'http://localhost:1', stage, root, log: quiet, fetchImpl: down });
      const s = await saved();
      expect(s.source).toBe('seed');
      expect(s.dataset.rules).toHaveLength(121);
    }
    expect(SEED_FILE).toMatch(/rootslocker_seed_rules\.json$/);
  });

  it('stops a real deployment when the rules cannot be read (no silent fallback)', async () => {
    await expect(snapshotShipCheck({ apiUrl: 'https://api.example', stage: 'production', root, log: quiet, fetchImpl: down })).rejects.toThrow(/Could not snapshot/);
    await expect(snapshotShipCheck({ apiUrl: 'https://api.example', stage: 'staging', root, log: quiet, fetchImpl: respond(500, {}) })).rejects.toThrow(/500/);
    await expect(snapshotShipCheck({ apiUrl: 'https://api.example', stage: 'production', root, log: quiet, fetchImpl: respond(200, { nope: true }) })).rejects.toThrow(/unexpected answer/);
  });

  it('reads a fixture in local and test builds only', async () => {
    const fixture = join(root, 'fixture.json');
    await writeFile(fixture, await readFile(SEED_FILE, 'utf8'));
    await snapshotShipCheck({ apiUrl: 'x', stage: 'test', fixture, root, log: quiet, fetchImpl: down });
    expect((await saved()).source).toBe('fixture');
    await expect(snapshotShipCheck({ apiUrl: 'x', stage: 'production', fixture, root, log: quiet, fetchImpl: down })).rejects.toThrow(/local and test builds only/);
  });
});

describe('topic copy', () => {
  it('has words for every product and country', () => {
    const products = messages<Record<string, { name: string; label: string; intro: string }>>('site.shipTopics.products');
    for (const p of SHIP_TOPIC_PRODUCTS) expect(products[p.key], p.key).toMatchObject({ name: expect.any(String), label: expect.any(String), intro: expect.any(String) });
    const countries = messages<Record<string, string>>('site.shipTopics.countries');
    for (const code of Object.values(SHIP_TOPIC_COUNTRIES)) expect(countries[code], code).toEqual(expect.any(String));
  });

  it('gives every topic a unique title and meta description', () => {
    const titles = SHIP_TOPICS.map((t) => topicCopy(t).metaTitle);
    expect(new Set(titles).size).toBe(SHIP_TOPICS.length);
    expect(topicCopy(SHIP_TOPICS.find((t) => t.slug === 'ghee-to-uk')!).h1).toBe('Can I send ghee from India to the UK?');
  });

  it('builds the FAQ answer from the verdict, the rule explanations and the disclaimer', () => {
    const page = resolveTopicPages(topicDataFromSnapshot({ generatedAt: 'x', source: 'api', live: LIVE as never })).published[0]!;
    expect(topicVerdictCopy(page).metaDescription).toMatch(/^Yes: Malayalam books can be sent from India to the UK/);
    expect(topicFaqAnswer(page)).toMatch(/^Yes\. Malayalam books can be sent from India to the UK\. Books are fine\. This is an indicative result/);
  });

  it('formats the last-checked date', () => {
    expect(formatCheckedDate('2026-11-10')).toBe('10 November 2026');
    expect(formatCheckedDate('2026-11-10T09:00:00Z')).toBe('10 November 2026');
  });
});
