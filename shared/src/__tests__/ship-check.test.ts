import { describe, expect, it } from 'vitest';
import seed from '../../../rootslocker_seed_rules.json';
import {
  decidingRuleType,
  evaluateShipCheck,
  findRules,
  normalizeHsCode,
  noticesFor,
  resolveCategories,
  selectableCountries,
  shipCheckWhatsAppUrl,
  stricter,
  type ShipCategory,
  type ShipRuleView,
  type ShipStatus,
  type ShipCheckDataset,
  type ShipRule,
} from '../ship-check';
import { parseDataset, toDataset } from '../ship-check-dataset';

const dataset = parseDataset(seed as ShipCheckDataset);
const asRules = (verified?: boolean): ShipRule[] =>
  dataset.rules.map((r) => ({ ...r, verified: verified ?? r.verified, createdAt: '', updatedAt: '', version: 1 }));
const EU = dataset.euMembers;

const cats: ShipCategory[] = [
  { id: 'spices', name: 'Spices', hsPrefixes: ['0904', '0910'] },
  { id: 'seeds', name: 'Seeds', hsPrefixes: ['12', '1209'] },
  { id: 'poppy', name: 'Poppy', hsPrefixes: ['120791'] },
  { id: 'sweets', name: 'Sweets', hsPrefixes: ['2106'] },
  { id: 'snacks', name: 'Snacks', hsPrefixes: ['2106', '1905'] },
];

let n = 0;
const rule = (o: Partial<ShipRule> & Pick<ShipRule, 'ruleType' | 'country' | 'category' | 'status'>): ShipRule => ({
  id: `r${++n}`, customerExplanation: `${o.ruleType} ${o.country} ${o.category} ${o.status}`, researchConfidence: 'high', verified: true,
  createdAt: '', updatedAt: '', version: 1, ...o,
});
const check = (p: Partial<Parameters<typeof evaluateShipCheck>[0]> & { rules: ShipRule[] }) =>
  evaluateShipCheck({ destination: 'JP', confidence: 'high', categories: cats, euMembers: EU, ...p });

describe('HS prefix matching', () => {
  it('uses the most specific prefix: 6, then 4, then 2 digits', () => {
    expect(resolveCategories({ hsCode: '120791', categories: cats })).toEqual({ categoryIds: ['poppy'], basis: 'HS_PREFIX' });
    expect(resolveCategories({ hsCode: '120910', categories: cats })).toEqual({ categoryIds: ['seeds'], basis: 'HS_PREFIX' });
    expect(resolveCategories({ hsCode: '120400', categories: cats })).toEqual({ categoryIds: ['seeds'], basis: 'HS_PREFIX' });
    expect(resolveCategories({ hsCode: '091091', categories: cats })).toEqual({ categoryIds: ['spices'], basis: 'HS_PREFIX' });
  });

  it('only matches prefixes from the start of the code', () => {
    expect(resolveCategories({ hsCode: '330904', categories: cats })).toEqual({ categoryIds: [], basis: 'NONE' });
  });

  it('returns every category tied on the same prefix, so the strictest rule wins', () => {
    expect(resolveCategories({ hsCode: '210690', categories: cats }).categoryIds.sort()).toEqual(['snacks', 'sweets']);
    const rules = [rule({ ruleType: 'import', country: 'JP', category: 'sweets', status: 'restricted' }), rule({ ruleType: 'import', country: 'JP', category: 'snacks', status: 'allowed' })];
    expect(check({ hsCode: '210690', rules }).status).toBe('restricted');
  });

  it('prefers the customer’s category, then the classifier’s, over HS prefixes', () => {
    expect(resolveCategories({ hsCode: '210690', classifierCategory: 'snacks', categories: cats })).toEqual({ categoryIds: ['snacks'], basis: 'CLASSIFIER' });
    expect(resolveCategories({ hsCode: '210690', classifierCategory: 'snacks', override: 'sweets', categories: cats })).toEqual({ categoryIds: ['sweets'], basis: 'CUSTOMER' });
    expect(resolveCategories({ hsCode: '091091', classifierCategory: 'other', categories: cats }).categoryIds).toEqual(['spices']);
    expect(resolveCategories({ hsCode: '091091', classifierCategory: 'made_up', categories: cats }).categoryIds).toEqual(['spices']);
  });

  it('normalises HS codes', () => {
    expect(normalizeHsCode('0405.90')).toBe('040590');
    expect(normalizeHsCode('4059')).toBeUndefined();
  });
});

describe('EU inheritance', () => {
  const rules = [
    rule({ ruleType: 'import', country: 'EU', category: 'spices', status: 'allowed' }),
    rule({ ruleType: 'import', country: 'DE', category: 'spices', status: 'prohibited' }),
  ];

  it('EU member states use EU rules', () => {
    expect(findRules(rules, 'import', 'spices', 'FR', EU).map((r) => r.country)).toEqual(['EU']);
    expect(check({ destination: 'FR', classifierCategory: 'spices', rules }).status).toBe('allowed');
  });

  it('a country rule overrides the EU rule for that country only', () => {
    expect(findRules(rules, 'import', 'spices', 'DE', EU).map((r) => r.country)).toEqual(['DE']);
    expect(check({ destination: 'DE', classifierCategory: 'spices', rules }).status).toBe('prohibited');
    expect(check({ destination: 'IT', classifierCategory: 'spices', rules }).status).toBe('allowed');
  });

  it('non-EU countries never use EU rules', () => {
    expect(findRules(rules, 'import', 'spices', 'GB', EU)).toEqual([]);
    expect(check({ destination: 'GB', classifierCategory: 'spices', rules })).toMatchObject({ status: 'needs_review', reviewReasons: ['NO_IMPORT_RULE'] });
  });

  it('customers pick countries, never "EU"', () => {
    const countries = selectableCountries(dataset.destinations, EU);
    expect(countries).toContain('DE');
    expect(countries).toContain('JP');
    expect(countries).not.toContain('EU');
    expect(countries).toHaveLength(6 + 27);
  });
});

describe('strictest wins', () => {
  it('orders prohibited > restricted > needs_review > limited > allowed', () => {
    expect(['allowed', 'limited', 'needs_review', 'restricted', 'prohibited'].reduce((a, b) => stricter(a as never, b as never))).toBe('prohibited');
    expect(stricter('restricted', 'needs_review')).toBe('restricted');
    expect(stricter('limited', 'needs_review')).toBe('needs_review');
  });

  it('combines export, import and carrier rules', () => {
    const rules = [
      rule({ ruleType: 'export', country: 'IN', category: 'spices', status: 'allowed' }),
      rule({ ruleType: 'import', country: 'JP', category: 'spices', status: 'limited' }),
      rule({ ruleType: 'carrier', country: 'ALL', category: 'spices', status: 'restricted' }),
    ];
    const res = check({ classifierCategory: 'spices', rules });
    expect(res.status).toBe('restricted');
    expect([res.rules.export.length, res.rules.import.length, res.rules.carrier.length]).toEqual([1, 1, 1]);
    expect(res.ruleRefs).toHaveLength(3);
  });

  it('never says allowed when no import rule matches', () => {
    expect(check({ classifierCategory: 'spices', rules: [rule({ ruleType: 'carrier', country: 'ALL', category: 'spices', status: 'allowed' })] }).status).toBe('needs_review');
    expect(check({ hsCode: '330904', rules: [] })).toMatchObject({ status: 'needs_review', reviewReasons: ['NO_CATEGORY'] });
  });

  it('a verified export ban still wins when there is no import rule', () => {
    expect(check({ classifierCategory: 'spices', rules: [rule({ ruleType: 'export', country: 'IN', category: 'spices', status: 'prohibited' })] }).status).toBe('prohibited');
  });

  it('low confidence is "needs review", unless the customer chose the category', () => {
    const rules = [rule({ ruleType: 'import', country: 'JP', category: 'spices', status: 'allowed' })];
    expect(check({ classifierCategory: 'spices', confidence: 'low', rules })).toMatchObject({ status: 'needs_review', reviewReasons: ['LOW_CONFIDENCE'] });
    expect(check({ categoryOverride: 'spices', confidence: 'low', rules }).status).toBe('allowed');
  });
});

describe('unverified rules', () => {
  it('count as "needs review" whatever their status', () => {
    for (const status of ['allowed', 'limited', 'restricted', 'prohibited'] as const) {
      const res = check({ classifierCategory: 'spices', rules: [rule({ ruleType: 'import', country: 'JP', category: 'spices', status, verified: false })] });
      expect(res).toMatchObject({ status: 'needs_review', reviewReasons: ['UNVERIFIED_RULE'] });
      expect(res.rules.import[0]).toMatchObject({ status, effectiveStatus: 'needs_review', verified: false });
    }
  });

  it('a verified stricter rule still wins over an unverified one', () => {
    const rules = [
      rule({ ruleType: 'import', country: 'JP', category: 'spices', status: 'allowed', verified: false }),
      rule({ ruleType: 'carrier', country: 'ALL', category: 'spices', status: 'prohibited' }),
    ];
    expect(check({ classifierCategory: 'spices', rules }).status).toBe('prohibited');
  });
});

describe('quantity limits', () => {
  const limited = rule({ ruleType: 'import', country: 'JP', category: 'spices', status: 'limited', maxQuantity: { value: 24, unit: 'pieces per item' } });

  it('warns with the limit when the quantity is over it, without blocking', () => {
    const res = check({ classifierCategory: 'spices', quantity: 30, rules: [limited] });
    expect(res.status).toBe('limited');
    expect(res.rules.import[0]!.quantityExceeded).toEqual({ limit: 24, unit: 'pieces per item', quantity: 30 });
    expect(check({ classifierCategory: 'spices', quantity: 24, rules: [limited] }).rules.import[0]!.quantityExceeded).toBeUndefined();
  });

  it('turns an "allowed" result into "limited" when over a per-item limit', () => {
    const allowedWithCap = { ...limited, status: 'allowed' as const };
    expect(check({ classifierCategory: 'spices', quantity: 30, rules: [allowedWithCap] }).status).toBe('limited');
  });

  it('does not compare kg or months against the quantity', () => {
    const kg = rule({ ruleType: 'import', country: 'JP', category: 'spices', status: 'limited', maxQuantity: { value: 20, unit: 'kg' } });
    expect(check({ classifierCategory: 'spices', quantity: 50, rules: [kg] }).rules.import[0]!.quantityExceeded).toBeUndefined();
  });
});

describe('seed dataset', () => {
  it('loads every record exactly as given', () => {
    expect(dataset.rules).toHaveLength(121);
    // Everything is unverified except the two battery carrier rules, which are the owner's decision.
    expect(dataset.rules.filter((r) => r.verified).map((r) => r.id).sort()).toEqual(['carrier.ALL.electronics_battery', 'carrier.ALL.power_banks']);
    expect(new Set(dataset.rules.map((r) => r.id)).size).toBe(121);
    expect(dataset.destinations.map((d) => d.code)).toEqual(['JP', 'US', 'CA', 'GB', 'AU', 'AE', 'EU']);
    expect(EU).toHaveLength(27);
    expect(dataset.sources).toHaveLength(24);
    expect(dataset.notices).toHaveLength(2);
    expect(dataset.categories.find((c) => c.id === 'wildlife_products')).toEqual({ id: 'wildlife_products', name: 'Wildlife products (ivory, shahtoosh, coral)', hsPrefixes: [] });
    const jpCosmetics = dataset.rules.find((r) => r.id === 'import.JP.cosmetics')!;
    expect(jpCosmetics).toMatchObject({ status: 'limited', maxQuantity: { value: 24, unit: 'pieces per item' }, researchConfidence: 'high' });
  });

  it('round-trips through export', () => {
    const rules = asRules();
    const again = parseDataset(toDataset({ ...dataset, rules, generated: '2026-10-26' }));
    expect(again.rules).toEqual(dataset.rules);
    expect(again.notices).toEqual(dataset.notices);
    expect(again.categories).toEqual(dataset.categories);
  });

  // The "done when" list, with the classifier's expected categories.
  const cases = [
    { product: 'Patanjali cow ghee 1L', hs: '040590', category: 'dairy_ghee', expect: { CA: 'prohibited', GB: 'prohibited', DE: 'prohibited', FR: 'prohibited', AU: 'prohibited' } },
    { product: 'MDH garam masala', hs: '091091', category: 'spices', expect: { CA: 'limited', AU: 'restricted' } },
    { product: 'Basmati rice 5kg', hs: '100630', category: 'rice_grains_pulses', expect: { JP: 'restricted', AU: 'prohibited' } },
    { product: 'Khus khus 200g', hs: '120791', category: 'poppy_seeds', expect: { AE: 'prohibited' } },
  ];

  it('shows "we’ll check this" for everything before rules are verified', () => {
    for (const c of cases) for (const dest of Object.keys(c.expect)) {
      expect(evaluateShipCheck({ hsCode: c.hs, classifierCategory: c.category, destination: dest, confidence: 'high', rules: asRules(), categories: dataset.categories, euMembers: EU }).status).toBe('needs_review');
    }
  });

  it('gives the seed status once rules are verified', () => {
    const rules = asRules(true);
    for (const c of cases) for (const [dest, status] of Object.entries(c.expect)) {
      expect({ product: c.product, dest, status: evaluateShipCheck({ hsCode: c.hs, classifierCategory: c.category, destination: dest, confidence: 'high', rules, categories: dataset.categories, euMembers: EU }).status })
        .toEqual({ product: c.product, dest, status });
    }
    const lipstick = evaluateShipCheck({ hsCode: '330410', classifierCategory: 'cosmetics', destination: 'JP', quantity: 30, confidence: 'high', rules, categories: dataset.categories, euMembers: EU });
    expect(lipstick.status).toBe('limited');
    expect(lipstick.rules.import[0]!.quantityExceeded).toEqual({ limit: 24, unit: 'pieces per item', quantity: 30 });
    for (const dest of ['JP', 'US', 'CA', 'GB', 'AU', 'AE', 'DE']) {
      const pb = evaluateShipCheck({ hsCode: '850760', classifierCategory: 'power_banks', destination: dest, confidence: 'high', rules, categories: dataset.categories, euMembers: EU });
      expect(pb.rules.carrier[0]).toMatchObject({ status: 'restricted', ruleId: 'carrier.ALL.power_banks' });
      expect(pb.status).toBe('restricted');
    }
  });

  it('shows the destination’s notices, including EU-wide ones for members', () => {
    expect(noticesFor(dataset.notices, 'US', EU).map((x) => x.severity)).toEqual(['warning']);
    expect(noticesFor(dataset.notices, 'GB', EU)).toHaveLength(1);
    expect(noticesFor([{ ...dataset.notices[0]!, country: 'EU' }], 'DE', EU)).toHaveLength(1);
  });
});

describe('WhatsApp link', () => {
  it('prefills product, quantity, HS code, destination and result', () => {
    const url = shipCheckWhatsAppUrl('+91 73068 13737', { product: 'Lakme lipstick', quantity: 30, hsCode: '330410', category: 'Cosmetics', destination: 'Japan', status: 'limited' });
    expect(url.startsWith('https://wa.me/917994972262?text=')).toBe(true);
    const text = decodeURIComponent(url.split('text=')[1]!);
    expect(text).toContain('Product: Lakme lipstick × 30');
    expect(text).toContain('HS 330410');
    expect(text).toContain('⚠️ Allowed, with limits');
  });
});

describe('decidingRuleType (result headline cause)', () => {
  const rule = (ruleType: 'export' | 'import' | 'carrier', effectiveStatus: ShipStatus, extra: Partial<ShipRuleView> = {}): ShipRuleView => ({
    ruleId: `${ruleType}.X.y`, version: 1, ruleType, country: 'X', category: 'y', status: effectiveStatus, effectiveStatus, verified: true, customerExplanation: '', ...extra,
  });
  const result = (status: ShipStatus, rules: Partial<Record<'export' | 'import' | 'carrier', ShipRuleView[]>>) => ({ status, rules: { export: [], import: [], carrier: [], ...rules } });

  it('names the carrier rule for a power bank that only the carrier restricts', () => {
    expect(decidingRuleType(result('restricted', { import: [rule('import', 'allowed')], carrier: [rule('carrier', 'restricted')] }))).toBe('carrier');
  });
  it('names the export or import rule when that one fails', () => {
    expect(decidingRuleType(result('prohibited', { export: [rule('export', 'prohibited')], carrier: [rule('carrier', 'allowed')] }))).toBe('export');
    expect(decidingRuleType(result('restricted', { import: [rule('import', 'restricted')], carrier: [rule('carrier', 'limited')] }))).toBe('import');
  });
  it('prefers export, then import, then carrier when several fail equally', () => {
    expect(decidingRuleType(result('restricted', { import: [rule('import', 'restricted')], carrier: [rule('carrier', 'restricted')] }))).toBe('import');
  });
  it('attributes a quantity limit to the rule that is exceeded', () => {
    const over = rule('import', 'allowed', { quantityExceeded: { limit: 2, unit: 'pieces', quantity: 5 } });
    expect(decidingRuleType(result('limited', { import: [over], carrier: [rule('carrier', 'allowed')] }))).toBe('import');
  });
  it('has no cause for allowed or needs_review results', () => {
    expect(decidingRuleType(result('allowed', { import: [rule('import', 'allowed')] }))).toBeUndefined();
    expect(decidingRuleType(result('needs_review', { carrier: [rule('carrier', 'needs_review')] }))).toBeUndefined();
  });
});

describe('power bank to Japan (seed rules, all verified)', () => {
  it('is restricted by the CARRIER rule, not by a permit or certificate rule', () => {
    const r = evaluateShipCheck({
      destination: 'JP', confidence: 'high', categoryOverride: 'power_banks', rules: asRules(true), categories: dataset.categories, euMembers: dataset.euMembers,
    });
    expect(r.status).toBe('restricted');
    // (Power banks have no import rule: with none on file the result is at least "needs a check", and the carrier rule decides.)
    expect(decidingRuleType(r)).toBe('carrier');
  });
});
