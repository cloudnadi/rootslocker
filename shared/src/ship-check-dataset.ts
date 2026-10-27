import {
  shipRuleId,
  type ShipCategory,
  type ShipCheckDataset,
  type ShipDestination,
  type ShipNotice,
  type ShipRule,
  type ShipSource,
} from './ship-check';

/**
 * Converts between the JSON dataset (rootslocker_seed_rules.json, admin import/export) and the
 * stored records. Values are taken exactly as given — statuses, explanations and `verified`
 * are never changed here.
 */
export interface ParsedDataset {
  categories: ShipCategory[];
  destinations: ShipDestination[];
  euMembers: string[];
  sources: ShipSource[];
  notices: ShipNotice[];
  rules: Array<Omit<ShipRule, 'createdAt' | 'updatedAt' | 'version'>>;
}

/**
 * Categories referenced by rules but not defined in the dataset get a record with no HS prefixes,
 * so the rule matches only when the classifier picks that category (approved for
 * `wildlife_products`). Listed in RULES_TO_REVIEW.md.
 */
const REFERENCED_CATEGORY_NAMES: Record<string, string> = {
  wildlife_products: 'Wildlife products (ivory, shahtoosh, coral)',
};
const humanise = (id: string) => id.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** Stable id for a notice: country + a short hash of its text. */
export function noticeId(country: string, text: string) {
  let h = 5381;
  for (const ch of text) h = ((h << 5) + h + ch.charCodeAt(0)) >>> 0;
  return `${country}.${h.toString(36)}`;
}

export function parseDataset(d: ShipCheckDataset): ParsedDataset {
  const categories: ShipCategory[] = d.categories.map((c) => ({ id: c.id, name: c.name, hsPrefixes: [...c.hs_prefixes] }));
  for (const id of new Set(d.rules.map((r) => r.category))) {
    if (!categories.some((c) => c.id === id)) categories.push({ id, name: REFERENCED_CATEGORY_NAMES[id] ?? humanise(id), hsPrefixes: [] });
  }
  return {
    categories,
    destinations: Object.entries(d.meta.destinations).map(([code, name]) => ({ code, name, active: true })),
    euMembers: [...d.meta.eu_members],
    sources: Object.entries(d.sources).map(([key, url]) => ({ key, url })),
    notices: d.country_notices.map((n) => ({
      id: (n as { id?: string }).id ?? noticeId(n.country, n.text), country: n.country, severity: n.severity, text: n.text,
      sourceUrl: n.source_url ?? undefined, verified: n.verified, active: n.active ?? true, internalNotes: n.internal_notes || undefined,
    })),
    rules: d.rules.map((r) => ({
      id: shipRuleId({ ruleType: r.rule_type, country: r.country, category: r.category }),
      ruleType: r.rule_type, country: r.country, category: r.category, status: r.status,
      customerExplanation: r.customer_explanation, internalNotes: r.internal_notes || undefined, sourceUrl: r.source_url ?? undefined,
      researchConfidence: r.research_confidence, maxQuantity: r.max_quantity ?? undefined, verified: r.verified,
      lastVerifiedDate: r.last_verified_date ?? undefined, verifiedBy: r.verified_by ?? undefined,
    })),
  };
}

/** Back to the dataset shape (for export), so a file can be edited in bulk and imported again. */
export function toDataset(p: Omit<ParsedDataset, 'rules'> & { rules: ShipRule[]; generated: string }): ShipCheckDataset {
  return {
    meta: {
      generated: p.generated,
      note: 'Exported from Admin → Can I Ship. Edit and import again; rules are matched by rule_type + country + category.',
      destinations: Object.fromEntries(p.destinations.map((d) => [d.code, d.name])),
      eu_members: p.euMembers,
    },
    sources: Object.fromEntries(p.sources.map((s) => [s.key, s.url])),
    categories: p.categories.map((c) => ({ id: c.id, name: c.name, hs_prefixes: c.hsPrefixes })),
    country_notices: p.notices.map((n) => ({
      id: n.id, country: n.country, severity: n.severity, text: n.text, source_url: n.sourceUrl ?? null, verified: n.verified,
      internal_notes: n.internalNotes ?? '', active: n.active,
    })) as ShipCheckDataset['country_notices'],
    rules: p.rules.map((r) => ({
      rule_type: r.ruleType, country: r.country, category: r.category, status: r.status, customer_explanation: r.customerExplanation,
      internal_notes: r.internalNotes ?? '', source_url: r.sourceUrl ?? null, research_confidence: r.researchConfidence,
      max_quantity: r.maxQuantity ?? null, verified: r.verified, last_verified_date: r.lastVerifiedDate ?? null, verified_by: r.verifiedBy ?? null,
    })),
  };
}
