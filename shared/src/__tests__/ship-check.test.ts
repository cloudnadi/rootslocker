import { describe, expect, it } from 'vitest';
import {
  combineShipCheck,
  evaluateShipCheck,
  findApplicableRule,
  normalizeHsCode,
  shipCheckWhatsAppUrl,
  type ShipCheckPart,
  type ShipRule,
} from '../ship-check';
import { SHIP_RULE_SEED } from '../ship-check-seed';

let n = 0;
const r = (o: Partial<ShipRule> & Pick<ShipRule, 'hsPrefix' | 'ruleType' | 'status'>): ShipRule => ({
  id: `r${++n}`, country: o.ruleType === 'EXPORT' ? 'IN' : 'JP', label: 'x', explanation: `${o.ruleType} ${o.hsPrefix} ${o.status}`,
  verified: true, createdAt: '', updatedAt: '', version: 1, ...o,
});

describe('HS prefix matching', () => {
  const rules = [
    r({ ruleType: 'IMPORT', hsPrefix: '04', status: 'LIMITED' }),
    r({ ruleType: 'IMPORT', hsPrefix: '0405', status: 'PROHIBITED' }),
    r({ ruleType: 'IMPORT', hsPrefix: '040590', status: 'ALLOWED' }),
    r({ ruleType: 'IMPORT', hsPrefix: '09', status: 'ALLOWED', country: 'GB' }),
    r({ ruleType: 'EXPORT', hsPrefix: '04', status: 'ALLOWED' }),
  ];

  it('picks the most specific prefix: 6 digits, then 4, then 2', () => {
    expect(findApplicableRule(rules, '040590', 'IMPORT', 'JP')?.hsPrefix).toBe('040590');
    expect(findApplicableRule(rules, '040510', 'IMPORT', 'JP')?.hsPrefix).toBe('0405');
    expect(findApplicableRule(rules, '040221', 'IMPORT', 'JP')?.hsPrefix).toBe('04');
  });

  it('only matches the rule type and country asked for', () => {
    expect(findApplicableRule(rules, '091091', 'IMPORT', 'JP')).toBeUndefined();
    expect(findApplicableRule(rules, '091091', 'IMPORT', 'GB')?.status).toBe('ALLOWED');
    expect(findApplicableRule(rules, '040590', 'EXPORT', 'IN')?.hsPrefix).toBe('04');
  });

  it('matches whole prefixes from the start of the code only', () => {
    expect(findApplicableRule([r({ ruleType: 'IMPORT', hsPrefix: '0590', status: 'ALLOWED' })], '040590', 'IMPORT', 'JP')).toBeUndefined();
  });

  it('applies "*" carrier rules everywhere, but a destination-specific one beats it', () => {
    const carrier = [r({ ruleType: 'CARRIER', hsPrefix: '8507', status: 'PROHIBITED', country: '*' })];
    expect(findApplicableRule(carrier, '850760', 'CARRIER', 'JP')?.status).toBe('PROHIBITED');
    expect(findApplicableRule(carrier, '850760', 'CARRIER', 'US')?.status).toBe('PROHIBITED');
    const both = [...carrier, r({ ruleType: 'CARRIER', hsPrefix: '8507', status: 'LIMITED', country: 'JP' })];
    expect(findApplicableRule(both, '850760', 'CARRIER', 'JP')?.status).toBe('LIMITED');
    expect(findApplicableRule([r({ ruleType: 'IMPORT', hsPrefix: '85', status: 'ALLOWED', country: '*' })], '850760', 'IMPORT', 'JP')).toBeUndefined();
  });

  it('on a tie, the stricter and then the unverified rule wins', () => {
    const tie = [r({ ruleType: 'IMPORT', hsPrefix: '09', status: 'ALLOWED' }), r({ ruleType: 'IMPORT', hsPrefix: '09', status: 'LIMITED' })];
    expect(findApplicableRule(tie, '090230', 'IMPORT', 'JP')?.status).toBe('LIMITED');
    const verified = [r({ ruleType: 'IMPORT', hsPrefix: '09', status: 'ALLOWED' }), r({ ruleType: 'IMPORT', hsPrefix: '09', status: 'ALLOWED', verified: false })];
    expect(findApplicableRule(verified, '090230', 'IMPORT', 'JP')?.verified).toBe(false);
  });

  it('normalises HS codes', () => {
    expect(normalizeHsCode('0405.90')).toBe('040590');
    expect(normalizeHsCode('4059')).toBeUndefined();
    expect(normalizeHsCode('04059012')).toBeUndefined();
  });
});

describe('strictest rule wins', () => {
  const part = (verdict: ShipCheckPart['verdict'], basis: ShipCheckPart['basis'] = 'RULE', ruleType: ShipCheckPart['ruleType'] = 'IMPORT'): ShipCheckPart => ({ ruleType, verdict, basis });

  it('prohibited beats limited and allowed', () => {
    expect(combineShipCheck([part('ALLOWED'), part('LIMITED'), part('PROHIBITED')], 'high').verdict).toBe('PROHIBITED');
  });

  it('limited beats allowed', () => {
    expect(combineShipCheck([part('ALLOWED'), part('LIMITED'), part('ALLOWED', 'NO_CARRIER_OBJECTION')], 'high').verdict).toBe('LIMITED');
  });

  it('is allowed only when every part is allowed', () => {
    expect(combineShipCheck([part('ALLOWED'), part('ALLOWED'), part('ALLOWED', 'NO_CARRIER_OBJECTION')], 'medium')).toEqual({ verdict: 'ALLOWED', reviewReasons: [] });
  });

  it('a missing export or import rule never reads as allowed', () => {
    expect(combineShipCheck([part('NEEDS_REVIEW', 'NO_RULE'), part('ALLOWED'), part('ALLOWED', 'NO_CARRIER_OBJECTION')], 'high')).toEqual({ verdict: 'NEEDS_REVIEW', reviewReasons: ['NO_RULE'] });
  });

  it('an unverified rule reads as needs review, even an unverified prohibition', () => {
    expect(combineShipCheck([part('ALLOWED'), part('NEEDS_REVIEW', 'UNVERIFIED_RULE')], 'high')).toEqual({ verdict: 'NEEDS_REVIEW', reviewReasons: ['UNVERIFIED_RULE'] });
  });

  it('a verified prohibition beats missing or unverified rules', () => {
    expect(combineShipCheck([part('NEEDS_REVIEW', 'NO_RULE'), part('PROHIBITED', 'RULE', 'CARRIER')], 'high').verdict).toBe('PROHIBITED');
  });

  it('low classification confidence always needs review', () => {
    expect(combineShipCheck([part('ALLOWED'), part('ALLOWED')], 'low')).toEqual({ verdict: 'NEEDS_REVIEW', reviewReasons: ['LOW_CONFIDENCE'] });
    expect(combineShipCheck([part('PROHIBITED')], 'low').verdict).toBe('NEEDS_REVIEW');
  });
});

describe('evaluateShipCheck', () => {
  const rules = [
    r({ ruleType: 'EXPORT', hsPrefix: '85', status: 'ALLOWED' }),
    r({ ruleType: 'IMPORT', hsPrefix: '85', status: 'ALLOWED' }),
    r({ ruleType: 'CARRIER', hsPrefix: '8507', status: 'PROHIBITED', country: '*', explanation: 'No power banks', sourceUrl: 'https://example.com', internalNotes: 'secret' }),
    r({ ruleType: 'IMPORT', hsPrefix: '8517', status: 'LIMITED', verified: false, explanation: 'draft text' }),
  ];

  it('combines export, import and carrier rules', () => {
    const res = evaluateShipCheck({ hsCode: '850760', destination: 'JP', confidence: 'high', rules });
    expect(res.verdict).toBe('PROHIBITED');
    expect(res.parts.map((p) => [p.ruleType, p.verdict])).toEqual([['EXPORT', 'ALLOWED'], ['IMPORT', 'ALLOWED'], ['CARRIER', 'PROHIBITED']]);
    expect(res.parts[2]).toMatchObject({ explanation: 'No power banks', sourceUrl: 'https://example.com', matchedPrefix: '8507' });
    expect(JSON.stringify(res)).not.toContain('secret');
  });

  it('no carrier rule is no carrier objection', () => {
    expect(evaluateShipCheck({ hsCode: '852872', destination: 'JP', confidence: 'medium', rules })).toMatchObject({ verdict: 'ALLOWED' });
  });

  it('never shows the text of an unverified rule', () => {
    const res = evaluateShipCheck({ hsCode: '851713', destination: 'JP', confidence: 'high', rules });
    expect(res.verdict).toBe('NEEDS_REVIEW');
    expect(JSON.stringify(res)).not.toContain('draft text');
  });

  it('a destination without rules needs review', () => {
    expect(evaluateShipCheck({ hsCode: '850760', destination: 'US', confidence: 'high', rules: rules.filter((x) => x.ruleType !== 'CARRIER') }).reviewReasons).toEqual(['NO_RULE']);
  });
});

describe('starter rules', () => {
  it('are all unverified drafts with valid prefixes and unique keys', () => {
    expect(SHIP_RULE_SEED.length).toBeGreaterThan(50);
    expect(SHIP_RULE_SEED.every((s) => s.verified === false)).toBe(true);
    expect(SHIP_RULE_SEED.every((s) => /^\d{2}(\d{2}){0,2}$/.test(s.hsPrefix))).toBe(true);
    expect(new Set(SHIP_RULE_SEED.map((s) => s.seedKey)).size).toBe(SHIP_RULE_SEED.length);
  });

  it('show "needs review" for the example products until verified', () => {
    const rules = SHIP_RULE_SEED.map((s, i) => ({ ...s, id: `s${i}`, createdAt: '', updatedAt: '', version: 1 }));
    for (const hs of ['040590', '340130', '091091', '100630', '850760']) {
      expect(evaluateShipCheck({ hsCode: hs, destination: 'JP', confidence: 'high', rules }).verdict).toBe('NEEDS_REVIEW');
    }
    const verified = rules.map((x) => ({ ...x, verified: true }));
    const verdict = (hs: string) => evaluateShipCheck({ hsCode: hs, destination: 'JP', confidence: 'high', rules: verified }).verdict;
    expect(verdict('040590')).toBe('LIMITED'); // ghee
    expect(verdict('340130')).toBe('LIMITED'); // face wash
    expect(verdict('091091')).toBe('LIMITED'); // garam masala
    expect(verdict('100630')).toBe('LIMITED'); // basmati rice
    expect(verdict('850760')).toBe('PROHIBITED'); // power bank
    expect(verdict('620442')).toBe('ALLOWED'); // cotton dress
    expect(verdict('711719')).toBe('LIMITED'); // imitation jewellery, not caught by the chapter-71 ban
  });
});

describe('WhatsApp link', () => {
  it('prefills product, HS code, destination and result', () => {
    const url = shipCheckWhatsAppUrl('+91 73068 13737', { product: 'Power bank 20000mAh', hsCode: '850760', category: 'Lithium-ion batteries', destination: 'Japan', verdict: 'PROHIBITED' });
    expect(url.startsWith('https://wa.me/917306813737?text=')).toBe(true);
    const text = decodeURIComponent(url.split('text=')[1]!);
    expect(text).toContain('Product: Power bank 20000mAh');
    expect(text).toContain('HS 850760');
    expect(text).toContain('Destination: Japan');
    expect(text).toContain('❌ Not allowed');
  });
});
