import {
  evaluateShipCheck,
  findRules,
  noticesFor,
  verdictOf,
  type MaxQuantity,
  type ShipCategory,
  type ShipCheckDataset,
  type ShipCheckResult,
  type ShipNotice,
  type ShipRule,
  type ShipRuleType,
  type ShipVerdict,
} from './ship-check';
import { parseDataset } from './ship-check-dataset';

/**
 * Search-friendly "Can I send X to Y?" pages, built from the "Can I ship this?" rules at build time.
 *
 * A topic is one product × one country, at `/can-i-ship-this/<product>-to-<country>/` (for example `ghee-to-uk`).
 * Its verdict comes from the same pure functions as the live checker (`evaluateShipCheck`: export rule `IN`, the
 * country's import rule or `EU` for members, carrier rule `ALL`, strictest wins), so a page never disagrees with it.
 *
 * Verified-only publishing: a topic gets a page only when it has an import rule and every rule it uses is
 * `verified: true`. Anything else produces no page, no sitemap entry and no internal link (see `resolveTopicPages`).
 *
 * The words on the page (H1, title, meta description, intro) are in `frontend/src/i18n/site-en.ts` under
 * `site.shipTopics.products.<product key>`, so all customer copy stays in one place.
 */

/** URL slug → ISO code for every country a topic can be about. Ireland uses the EU rules. */
export const SHIP_TOPIC_COUNTRIES = {
  uk: 'GB',
  ireland: 'IE',
  canada: 'CA',
  australia: 'AU',
  japan: 'JP',
  usa: 'US',
  uae: 'AE',
} as const;
export type ShipTopicCountrySlug = keyof typeof SHIP_TOPIC_COUNTRIES;

/** Pages that link to the relevant published topics. */
export type ShipTopicPlacement = 'onam' | 'diwali';

export interface ShipTopicProduct {
  /** URL part before `-to-`, and the copy key in site-en.ts. */
  key: string;
  /** What the checker box is prefilled with (`?q=`). Must classify to `category` by name (a unit test checks this). */
  query: string;
  /** The checker category id. */
  category: string;
  countries: readonly ShipTopicCountrySlug[];
  /** Product keys to suggest when this one can't be sent ("what to send instead"). */
  instead: readonly string[];
  /** Festival pages that link to this product's published topics. */
  placements?: readonly ShipTopicPlacement[];
}

const UK_IE_CA_AU = ['uk', 'ireland', 'canada', 'australia'] as const;
const UK_CA_AU = ['uk', 'canada', 'australia'] as const;

/** The topic list from "RootsLocker search pages built on the Can I ship this? checker" (17 topics). */
export const SHIP_TOPIC_PRODUCTS: readonly ShipTopicProduct[] = [
  { key: 'ayurvedic-medicine', query: 'Ayurvedic medicine', category: 'ayurvedic_herbal', countries: [...UK_IE_CA_AU, 'japan'], instead: ['sarees-and-set-mundu', 'malayalam-books'] },
  { key: 'ghee', query: 'ghee', category: 'dairy_ghee', countries: ['uk', 'canada', 'australia', 'ireland'], instead: ['banana-chips-and-snacks', 'spices', 'pickles'], placements: ['onam', 'diwali'] },
  { key: 'banana-chips-and-snacks', query: 'banana chips', category: 'snacks_veg', countries: UK_CA_AU, instead: ['spices', 'malayalam-books'], placements: ['onam', 'diwali'] },
  { key: 'pickles', query: 'pickles', category: 'pickles_veg', countries: UK_CA_AU, instead: ['banana-chips-and-snacks', 'spices'], placements: ['onam'] },
  { key: 'spices', query: 'spices', category: 'spices', countries: ['australia', 'uk', 'canada', 'japan'], instead: ['banana-chips-and-snacks', 'pickles', 'sarees-and-set-mundu'], placements: ['diwali'] },
  { key: 'matta-rice', query: 'Kerala matta rice', category: 'rice_grains_pulses', countries: ['australia', 'canada'], instead: ['spices', 'banana-chips-and-snacks'], placements: ['onam'] },
  { key: 'dried-fish', query: 'dried fish', category: 'fish_dried', countries: UK_CA_AU, instead: ['pickles', 'spices'] },
  { key: 'sarees-and-set-mundu', query: 'saree', category: 'clothing', countries: [...UK_IE_CA_AU, 'japan'], instead: ['malayalam-books', 'nilavilakku-and-pooja-items'], placements: ['onam', 'diwali'] },
  { key: 'nilavilakku-and-pooja-items', query: 'nilavilakku brass lamp', category: 'religious_metal', countries: UK_CA_AU, instead: ['sarees-and-set-mundu', 'malayalam-books'], placements: ['onam', 'diwali'] },
  { key: 'malayalam-books', query: 'Malayalam books', category: 'books', countries: ['uk', 'canada', 'australia', 'japan'], instead: ['sarees-and-set-mundu', 'nilavilakku-and-pooja-items'] },
  { key: 'prescription-medicines', query: 'prescription medicines', category: 'prescription_meds', countries: [...UK_IE_CA_AU, 'japan'], instead: [] },
  { key: 'hair-oil-and-cosmetics', query: 'hair oil', category: 'cosmetics', countries: ['japan'], instead: ['sarees-and-set-mundu', 'malayalam-books'] },
  { key: 'indian-sweets', query: 'mithai', category: 'milk_sweets', countries: ['uk', 'canada', 'australia', 'japan'], instead: ['banana-chips-and-snacks', 'spices'], placements: ['diwali'] },
  { key: 'rudraksha-and-seed-rakhis', query: 'rudraksha', category: 'religious_seed', countries: ['australia'], instead: ['nilavilakku-and-pooja-items', 'sarees-and-set-mundu'] },
  { key: 'tea', query: 'tea', category: 'tea', countries: ['australia'], instead: ['banana-chips-and-snacks', 'sarees-and-set-mundu', 'malayalam-books'] },
  { key: 'phones-and-laptops', query: 'phone or laptop', category: 'electronics_battery', countries: [...UK_IE_CA_AU, 'japan', 'usa', 'uae'], instead: [] },
];

export interface ShipTopic {
  /** `<product>-to-<country>`, e.g. `ghee-to-uk`. */
  slug: string;
  productKey: string;
  query: string;
  category: string;
  countrySlug: ShipTopicCountrySlug;
  /** ISO code of the destination. */
  destination: string;
  /** Topic slugs (same country) to suggest when this one can't be sent. */
  instead: string[];
  placements: ShipTopicPlacement[];
}

export const shipTopicSlug = (productKey: string, countrySlug: string) => `${productKey}-to-${countrySlug}`;

/** Every topic, one per product × country. */
export const SHIP_TOPICS: readonly ShipTopic[] = SHIP_TOPIC_PRODUCTS.flatMap((p) =>
  p.countries.map((c) => ({
    slug: shipTopicSlug(p.key, c),
    productKey: p.key,
    query: p.query,
    category: p.category,
    countrySlug: c,
    destination: SHIP_TOPIC_COUNTRIES[c],
    instead: p.instead.filter((k) => SHIP_TOPIC_PRODUCTS.some((o) => o.key === k && o.countries.includes(c))).map((k) => shipTopicSlug(k, c)),
    placements: [...(p.placements ?? [])],
  })),
);

/** The topic for a URL slug, or undefined. Splits on the last `-to-` so a product key may itself contain "to". */
export function resolveShipTopic(slug: string, topics: readonly ShipTopic[] = SHIP_TOPICS): ShipTopic | undefined {
  const at = slug.lastIndexOf('-to-');
  if (at <= 0) return undefined;
  const productKey = slug.slice(0, at);
  const countrySlug = slug.slice(at + 4);
  return topics.find((t) => t.productKey === productKey && t.countrySlug === countrySlug);
}

/** The ISO code for a country slug (`uk` → `GB`), or undefined. */
export const shipTopicCountry = (slug: string): string | undefined => (SHIP_TOPIC_COUNTRIES as Record<string, string>)[slug];

/** What the build reads: the current rules, categories, EU members and notices (no internal notes). */
export interface ShipTopicData {
  rules: ShipRule[];
  categories: ShipCategory[];
  euMembers: string[];
  notices: ShipNotice[];
  whatsappNumber?: string;
}

/**
 * The build-time snapshot written by `frontend/scripts/snapshot-ship-check.mjs`: either the live API's
 * `/public/ship-check/rules` answer or, for local builds and tests, a dataset file in the seed format.
 */
export type ShipCheckSnapshot =
  | { generatedAt: string; source: 'api'; live: { rules: Array<Omit<ShipRule, 'createdAt' | 'updatedAt'> & Partial<Pick<ShipRule, 'createdAt' | 'updatedAt'>>>; categories: ShipCategory[]; euMembers: string[]; notices: ShipNotice[]; whatsappNumber?: string } }
  | { generatedAt: string; source: 'seed' | 'fixture'; dataset: ShipCheckDataset };

export function topicDataFromSnapshot(s: ShipCheckSnapshot): ShipTopicData {
  if (s.source === 'api') {
    return {
      rules: s.live.rules.map((r) => ({ createdAt: '', updatedAt: '', ...r })),
      categories: s.live.categories,
      euMembers: s.live.euMembers,
      notices: s.live.notices,
      whatsappNumber: s.live.whatsappNumber,
    };
  }
  const parsed = parseDataset(s.dataset);
  return {
    rules: parsed.rules.map((r) => ({ ...r, version: 1, createdAt: '', updatedAt: '' })),
    categories: parsed.categories,
    euMembers: parsed.euMembers,
    notices: parsed.notices,
  };
}

export type ShipTopicSkipReason =
  | { code: 'UNKNOWN_CATEGORY' }
  | { code: 'NO_IMPORT_RULE' }
  | { code: 'UNVERIFIED_RULES'; ruleIds: string[] };

export interface ShipTopicPage {
  topic: ShipTopic;
  /** Exactly what the live checker returns for this category and country. */
  result: ShipCheckResult;
  verdict: ShipVerdict;
  categoryName: string;
  /** Active notices for the destination (the checker shows these too). */
  notices: Array<Pick<ShipNotice, 'country' | 'severity' | 'text' | 'sourceUrl'>>;
  /** Per-item or per-parcel limits from the rules used, if any. */
  quantityLimits: Array<MaxQuantity & { ruleType: ShipRuleType }>;
  /** The oldest `lastVerifiedDate` of the rules used (a page is only as fresh as its stalest rule). */
  lastChecked?: string;
}

export interface ShipTopicResolution {
  published: ShipTopicPage[];
  skipped: Array<{ topic: ShipTopic; reasons: ShipTopicSkipReason[] }>;
}

const RULE_TYPES: readonly ShipRuleType[] = ['export', 'import', 'carrier'];

/**
 * Which topics get a page. A topic is published only when its category exists, it has an import rule for the
 * destination (or the EU), and every rule it uses is verified. Everything else is skipped with the reasons.
 * "What to send instead" links are limited to other published topics that can be sent (✅ or ⚠️).
 */
export function resolveTopicPages(data: ShipTopicData, topics: readonly ShipTopic[] = SHIP_TOPICS): ShipTopicResolution {
  const published: ShipTopicPage[] = [];
  const skipped: ShipTopicResolution['skipped'] = [];
  for (const topic of topics) {
    const category = data.categories.find((c) => c.id === topic.category);
    if (!category) {
      skipped.push({ topic, reasons: [{ code: 'UNKNOWN_CATEGORY' }] });
      continue;
    }
    const used = RULE_TYPES.flatMap((type) => findRules(data.rules, type, topic.category, topic.destination, data.euMembers));
    const reasons: ShipTopicSkipReason[] = [];
    if (!used.some((r) => r.ruleType === 'import')) reasons.push({ code: 'NO_IMPORT_RULE' });
    const unverified = used.filter((r) => !r.verified).map((r) => r.id);
    if (unverified.length) reasons.push({ code: 'UNVERIFIED_RULES', ruleIds: unverified });
    if (reasons.length) {
      skipped.push({ topic, reasons });
      continue;
    }
    const result = evaluateShipCheck({ destination: topic.destination, confidence: 'high', categoryOverride: topic.category, rules: data.rules, categories: data.categories, euMembers: data.euMembers });
    const dates = used.map((r) => r.lastVerifiedDate).filter((d): d is string => !!d).sort();
    published.push({
      topic,
      result,
      verdict: verdictOf(result.status),
      categoryName: category.name,
      notices: noticesFor(data.notices, topic.destination, data.euMembers).map(({ country, severity, text, sourceUrl }) => ({ country, severity, text, sourceUrl })),
      quantityLimits: used.filter((r) => r.maxQuantity).map((r) => ({ ...r.maxQuantity!, ruleType: r.ruleType })),
      lastChecked: dates[0],
    });
  }
  const sendable = new Set(published.filter((p) => p.verdict === 'ALLOWED' || p.verdict === 'LIMITS').map((p) => p.topic.slug));
  for (const p of published) p.topic = { ...p.topic, instead: p.topic.instead.filter((s) => sendable.has(s)) };
  return { published, skipped };
}

/** One line per skipped topic, for the build log. */
export function describeSkip(s: ShipTopicResolution['skipped'][number]): string {
  const why = s.reasons.map((r) => (r.code === 'UNVERIFIED_RULES' ? `unverified: ${r.ruleIds.join(', ')}` : r.code === 'NO_IMPORT_RULE' ? `no import rule for ${s.topic.destination}` : `unknown category ${s.topic.category}`));
  return `${s.topic.slug}: ${why.join('; ')}`;
}
