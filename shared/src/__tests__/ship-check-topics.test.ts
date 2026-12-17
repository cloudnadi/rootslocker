import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ShipCheckDataset } from '../ship-check';
import { matchKnownProduct } from '../ship-check-products';
import {
  SHIP_TOPICS,
  SHIP_TOPIC_PRODUCTS,
  describeSkip,
  resolveShipTopic,
  resolveTopicPages,
  shipTopicCountry,
  topicDataFromSnapshot,
  type ShipTopicData,
} from '../ship-check-topics';

const seed = JSON.parse(readFileSync(join(__dirname, '../../../rootslocker_seed_rules.json'), 'utf8')) as ShipCheckDataset;
const seedData = () => topicDataFromSnapshot({ generatedAt: '2026-12-17', source: 'seed', dataset: structuredClone(seed) });

/** A copy of the data with the given rules marked verified (test-only: the seed file is never changed). */
function withVerified(data: ShipTopicData, ids: string[], date = '2026-12-01'): ShipTopicData {
  return { ...data, rules: data.rules.map((r) => (ids.includes(r.id) ? { ...r, verified: true, lastVerifiedDate: date } : r)) };
}
const slugs = (pages: { topic: { slug: string } }[]) => pages.map((p) => p.topic.slug).sort();

describe('topic definitions', () => {
  it('covers the 17 topics from the plan (16 products, Ayurvedic to Japan shares a product) with unique slugs', () => {
    expect(SHIP_TOPIC_PRODUCTS).toHaveLength(16);
    expect(new Set(SHIP_TOPICS.map((t) => t.slug)).size).toBe(SHIP_TOPICS.length);
    expect(SHIP_TOPICS.map((t) => t.slug)).toEqual(expect.arrayContaining(['ghee-to-uk', 'sarees-and-set-mundu-to-ireland', 'ayurvedic-medicine-to-japan', 'hair-oil-and-cosmetics-to-japan', 'rudraksha-and-seed-rakhis-to-australia', 'tea-to-australia', 'phones-and-laptops-to-uae']));
    for (const t of SHIP_TOPICS) expect(t.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*-to-[a-z]+$/);
  });

  it('uses only categories that exist in the rules data', () => {
    const ids = new Set(seedData().categories.map((c) => c.id));
    for (const p of SHIP_TOPIC_PRODUCTS) expect(ids, p.key).toContain(p.category);
  });

  it('prefills the checker with a search that the live checker classifies into the same category', () => {
    for (const p of SHIP_TOPIC_PRODUCTS) expect(matchKnownProduct(p.query)?.category, p.query).toBe(p.category);
  });

  it('suggests "instead" topics only for the same country', () => {
    for (const t of SHIP_TOPICS) for (const s of t.instead) expect(s.endsWith(`-to-${t.countrySlug}`), `${t.slug} → ${s}`).toBe(true);
  });
});

describe('resolveShipTopic', () => {
  it('finds a topic by its slug', () => {
    expect(resolveShipTopic('ghee-to-uk')).toMatchObject({ productKey: 'ghee', countrySlug: 'uk', destination: 'GB', category: 'dairy_ghee' });
    expect(resolveShipTopic('sarees-and-set-mundu-to-ireland')).toMatchObject({ destination: 'IE', category: 'clothing' });
  });

  it('rejects unknown products, countries and malformed slugs', () => {
    for (const s of ['ghee-to-mars', 'caviar-to-uk', 'ghee', '-to-uk', 'ghee-to-', 'tea-to-uk', '']) expect(resolveShipTopic(s), s).toBeUndefined();
  });

  it('maps country slugs to ISO codes', () => {
    expect(shipTopicCountry('uk')).toBe('GB');
    expect(shipTopicCountry('ireland')).toBe('IE');
    expect(shipTopicCountry('germany')).toBeUndefined();
  });
});

describe('verified-only publishing', () => {
  it('publishes nothing from today’s seed data (only the two battery carrier rules are verified)', () => {
    const { published, skipped } = resolveTopicPages(seedData());
    expect(published).toEqual([]);
    expect(skipped).toHaveLength(SHIP_TOPICS.length);
    const phones = skipped.find((s) => s.topic.slug === 'phones-and-laptops-to-uk')!;
    // The carrier rule is verified; the UK import rule is not, so the page still waits.
    expect(phones.reasons).toEqual([{ code: 'UNVERIFIED_RULES', ruleIds: ['import.GB.electronics_battery'] }]);
  });

  it('skips a topic with no import rule, even when its other rules are verified', () => {
    const data = withVerified(seedData(), ['import.CA.ayurvedic_herbal']);
    const s = resolveTopicPages(data).skipped.find((x) => x.topic.slug === 'ayurvedic-medicine-to-uk')!;
    expect(s.reasons).toEqual([{ code: 'NO_IMPORT_RULE' }]);
    expect(describeSkip(s)).toBe('ayurvedic-medicine-to-uk: no import rule for GB');
  });

  it('publishes a topic once every rule it uses is verified, and only then', () => {
    let data = withVerified(seedData(), ['import.GB.clothing', 'import.EU.clothing', 'import.GB.dairy_ghee']);
    let r = resolveTopicPages(data);
    expect(slugs(r.published)).toEqual(['sarees-and-set-mundu-to-ireland', 'sarees-and-set-mundu-to-uk']);
    // Ghee also uses the carrier rule, which is not verified yet.
    expect(r.skipped.find((s) => s.topic.slug === 'ghee-to-uk')!.reasons).toEqual([{ code: 'UNVERIFIED_RULES', ruleIds: ['carrier.ALL.dairy_ghee'] }]);

    data = withVerified(data, ['carrier.ALL.dairy_ghee']);
    r = resolveTopicPages(data);
    expect(slugs(r.published)).toEqual(['ghee-to-uk', 'sarees-and-set-mundu-to-ireland', 'sarees-and-set-mundu-to-uk']);
  });

  it('computes the verdict with the checker’s rules: country rule, EU for members, carrier, strictest wins', () => {
    const data = withVerified(seedData(), ['import.GB.clothing', 'import.EU.clothing', 'import.GB.dairy_ghee', 'carrier.ALL.dairy_ghee', 'import.JP.cosmetics']);
    const pages = resolveTopicPages(data).published;
    const ireland = pages.find((p) => p.topic.slug === 'sarees-and-set-mundu-to-ireland')!;
    expect(ireland).toMatchObject({ verdict: 'ALLOWED', result: { status: 'allowed', rules: { import: [{ ruleId: 'import.EU.clothing', country: 'EU' }] } } });
    const ghee = pages.find((p) => p.topic.slug === 'ghee-to-uk')!;
    expect(ghee).toMatchObject({ verdict: 'CANNOT_SHIP', result: { status: 'prohibited' } });
    expect(ghee.result.rules.carrier.map((r) => r.ruleId)).toEqual(['carrier.ALL.dairy_ghee']);
    const cosmetics = pages.find((p) => p.topic.slug === 'hair-oil-and-cosmetics-to-japan')!;
    expect(cosmetics).toMatchObject({ verdict: 'LIMITS', quantityLimits: [{ value: 24, unit: 'pieces per item', ruleType: 'import' }] });
  });

  it('shows the active notices for the destination and the oldest verification date', () => {
    let data = withVerified(seedData(), ['import.GB.clothing'], '2026-12-05');
    data = withVerified(data, ['import.GB.electronics_battery'], '2026-12-10');
    const pages = resolveTopicPages(data).published;
    expect(pages.find((p) => p.topic.slug === 'sarees-and-set-mundu-to-uk')!.notices.map((n) => n.text)).toEqual([expect.stringContaining('Northern Ireland')]);
    // Phones use the UK import rule (10 Dec) and the carrier rule (verified 10 Nov in the seed): the older date shows.
    expect(pages.find((p) => p.topic.slug === 'phones-and-laptops-to-uk')!.lastChecked).toBe('2026-11-10');
  });

  it('links "what to send instead" only to published topics that can be sent', () => {
    // Ghee to the UK is ❌; sarees are not in its list, spices are unverified, banana chips are published and ✅.
    const data = withVerified(seedData(), ['import.GB.dairy_ghee', 'carrier.ALL.dairy_ghee', 'import.GB.snacks_veg']);
    const ghee = resolveTopicPages(data).published.find((p) => p.topic.slug === 'ghee-to-uk')!;
    expect(ghee.topic.instead).toEqual(['banana-chips-and-snacks-to-uk']);
  });
});

describe('topicDataFromSnapshot', () => {
  it('reads the live API shape', () => {
    const live = topicDataFromSnapshot({
      generatedAt: 'x',
      source: 'api',
      live: { rules: [{ id: 'import.GB.books', version: 3, ruleType: 'import', country: 'GB', category: 'books', status: 'allowed', customerExplanation: 'Fine.', researchConfidence: 'high', verified: true, lastVerifiedDate: '2026-12-01' }], categories: [{ id: 'books', name: 'Books', hsPrefixes: ['49'] }], euMembers: [], notices: [], whatsappNumber: '911' },
    });
    expect(live.rules[0]).toMatchObject({ id: 'import.GB.books', version: 3, createdAt: '' });
    expect(live.whatsappNumber).toBe('911');
    expect(resolveTopicPages(live).published.map((p) => p.topic.slug)).toEqual(['malayalam-books-to-uk']);
  });
});
