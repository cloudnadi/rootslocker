import type { BaseEntity } from './types';

/**
 * "Can I ship this?" — the rule engine behind the public checker, shopping requests and
 * expected packages. A product's 6-digit HS code is checked against three rule tables:
 *
 *   EXPORT  — India's export rules            (country = 'IN')
 *   IMPORT  — the destination's import rules  (country = destination, e.g. 'JP')
 *   CARRIER — what our carriers refuse even when customs allows it
 *             (country = destination, or '*' for every destination)
 *
 * Within a table the most specific prefix wins (6 → 4 → 2 digits). The three outcomes are
 * then combined and the strictest wins. "Allowed" is never inferred from a missing rule:
 * export and import need a verified matching rule; carrier rules are a refusal list, so no
 * carrier rule means no carrier objection. Unverified rules always read as "needs review".
 */
export const SHIP_RULE_TYPES = ['EXPORT', 'IMPORT', 'CARRIER'] as const;
export type ShipRuleType = (typeof SHIP_RULE_TYPES)[number];

export const SHIP_RULE_STATUSES = ['ALLOWED', 'LIMITED', 'PROHIBITED'] as const;
export type ShipRuleStatus = (typeof SHIP_RULE_STATUSES)[number];

export type ShipVerdict = ShipRuleStatus | 'NEEDS_REVIEW';
export type HsConfidence = 'high' | 'medium' | 'low';

/** Origin of every shipment: our India locker. */
export const SHIP_CHECK_ORIGIN = 'IN';
/** Carrier rules with this country apply to every destination. */
export const ANY_COUNTRY = '*';

export interface ShipRule extends BaseEntity {
  /** 2, 4 or 6 digits. */
  hsPrefix: string;
  country: string;
  ruleType: ShipRuleType;
  status: ShipRuleStatus;
  /** Short category name for the admin list, e.g. "Ghee and butter". */
  label: string;
  /** Shown to customers once the rule is verified. */
  explanation: string;
  /** Never shown to customers. */
  internalNotes?: string;
  sourceUrl?: string;
  lastVerifiedDate?: string;
  verified: boolean;
  /** Set on rules loaded from the starter set, so reloading never duplicates them. */
  seedKey?: string;
  /** When the starter set last wrote this rule; a later edit makes `updatedAt` differ. */
  seededAt?: string;
}

export interface HsSuggestion {
  hsCode: string;
  /** Plain-English category, e.g. "Ghee (clarified butter)". */
  description: string;
}

export interface HsClassification extends HsSuggestion {
  confidence: HsConfidence;
  alternatives: HsSuggestion[];
}

export interface ShipCheckPart {
  ruleType: ShipRuleType;
  verdict: ShipVerdict;
  /** Why this part reached its verdict. */
  basis: 'RULE' | 'UNVERIFIED_RULE' | 'NO_RULE' | 'NO_CARRIER_OBJECTION';
  /** Only for verified rules: the customer-facing explanation and source. */
  explanation?: string;
  sourceUrl?: string;
  matchedPrefix?: string;
}

export interface ShipCheckResult {
  hsCode: string;
  destination: string;
  verdict: ShipVerdict;
  confidence: HsConfidence;
  /** Why the overall verdict is "needs review", when it is. */
  reviewReasons: Array<'LOW_CONFIDENCE' | 'NO_RULE' | 'UNVERIFIED_RULE'>;
  parts: ShipCheckPart[];
}

export const HS_PREFIX_PATTERN = /^\d{2}(\d{2}){0,2}$/;

/** Digits only; returns the 6-digit code or undefined when it is not one. */
export function normalizeHsCode(code: string): string | undefined {
  const digits = code.replace(/[\s.]/g, '');
  return /^\d{6}$/.test(digits) ? digits : undefined;
}

const STRICTNESS: Record<ShipRuleStatus, number> = { ALLOWED: 0, LIMITED: 1, PROHIBITED: 2 };

/**
 * The rule of one type that applies to an HS code: the longest matching prefix wins; an exact
 * country beats a '*' carrier rule; among equals the strictest status, then an unverified rule
 * (so a doubtful duplicate is never hidden by a verified "allowed").
 */
export function findApplicableRule(rules: readonly ShipRule[], hsCode: string, ruleType: ShipRuleType, country: string): ShipRule | undefined {
  const candidates = rules.filter(
    (r) =>
      r.ruleType === ruleType &&
      (r.country === country || (ruleType === 'CARRIER' && r.country === ANY_COUNTRY)) &&
      HS_PREFIX_PATTERN.test(r.hsPrefix) &&
      hsCode.startsWith(r.hsPrefix),
  );
  return candidates.sort(
    (a, b) =>
      b.hsPrefix.length - a.hsPrefix.length ||
      Number(b.country !== ANY_COUNTRY) - Number(a.country !== ANY_COUNTRY) ||
      STRICTNESS[b.status] - STRICTNESS[a.status] ||
      Number(a.verified) - Number(b.verified),
  )[0];
}

export function checkPart(rule: ShipRule | undefined, ruleType: ShipRuleType): ShipCheckPart {
  if (!rule) {
    return ruleType === 'CARRIER'
      ? { ruleType, verdict: 'ALLOWED', basis: 'NO_CARRIER_OBJECTION' }
      : { ruleType, verdict: 'NEEDS_REVIEW', basis: 'NO_RULE' };
  }
  if (!rule.verified) return { ruleType, verdict: 'NEEDS_REVIEW', basis: 'UNVERIFIED_RULE', matchedPrefix: rule.hsPrefix };
  return { ruleType, verdict: rule.status, basis: 'RULE', explanation: rule.explanation, sourceUrl: rule.sourceUrl, matchedPrefix: rule.hsPrefix };
}

/**
 * Strictest wins: a low-confidence category → needs review (any rule might be the wrong one);
 * then a verified prohibition → not allowed; otherwise anything unverified or missing → needs
 * review; otherwise any limit → allowed with limits; else allowed.
 */
export function combineShipCheck(parts: readonly ShipCheckPart[], confidence: HsConfidence): Pick<ShipCheckResult, 'verdict' | 'reviewReasons'> {
  const reviewReasons: ShipCheckResult['reviewReasons'] = [];
  if (confidence === 'low') reviewReasons.push('LOW_CONFIDENCE');
  if (parts.some((p) => p.basis === 'NO_RULE')) reviewReasons.push('NO_RULE');
  if (parts.some((p) => p.basis === 'UNVERIFIED_RULE')) reviewReasons.push('UNVERIFIED_RULE');

  if (confidence === 'low') return { verdict: 'NEEDS_REVIEW', reviewReasons };
  if (parts.some((p) => p.verdict === 'PROHIBITED')) return { verdict: 'PROHIBITED', reviewReasons: [] };
  if (reviewReasons.length) return { verdict: 'NEEDS_REVIEW', reviewReasons };
  if (parts.some((p) => p.verdict === 'LIMITED')) return { verdict: 'LIMITED', reviewReasons };
  return { verdict: 'ALLOWED', reviewReasons };
}

export function evaluateShipCheck(params: { hsCode: string; destination: string; confidence: HsConfidence; rules: readonly ShipRule[] }): ShipCheckResult {
  const { hsCode, destination, confidence, rules } = params;
  const parts = [
    checkPart(findApplicableRule(rules, hsCode, 'EXPORT', SHIP_CHECK_ORIGIN), 'EXPORT'),
    checkPart(findApplicableRule(rules, hsCode, 'IMPORT', destination), 'IMPORT'),
    checkPart(findApplicableRule(rules, hsCode, 'CARRIER', destination), 'CARRIER'),
  ];
  return { hsCode, destination, confidence, parts, ...combineShipCheck(parts, confidence) };
}

export const SHIP_VERDICT_EMOJI: Record<ShipVerdict, string> = { ALLOWED: '✅', LIMITED: '⚠️', PROHIBITED: '❌', NEEDS_REVIEW: '❓' };
export const SHIP_VERDICT_LABEL: Record<ShipVerdict, string> = {
  ALLOWED: 'Allowed',
  LIMITED: 'Allowed with limits',
  PROHIBITED: 'Not allowed',
  NEEDS_REVIEW: 'Needs review',
};

/** wa.me link with the product, HS code, destination and result prefilled. */
export function shipCheckWhatsAppUrl(
  number: string,
  p: { product?: string; hsCode?: string; category?: string; destination?: string; verdict?: ShipVerdict },
): string {
  const lines = [
    'Hi RootsLocker, can you confirm whether I can ship this?',
    p.product ? `Product: ${p.product}` : undefined,
    p.category || p.hsCode ? `Category: ${[p.category, p.hsCode && `HS ${p.hsCode}`].filter(Boolean).join(' — ')}` : undefined,
    p.destination ? `Destination: ${p.destination}` : undefined,
    p.verdict ? `Checker result: ${SHIP_VERDICT_EMOJI[p.verdict]} ${SHIP_VERDICT_LABEL[p.verdict]}` : undefined,
  ].filter(Boolean);
  return `https://wa.me/${number.replace(/\D/g, '')}?text=${encodeURIComponent(lines.join('\n'))}`;
}

/** Saved on a shopping-request item or expected package. The verdict is always computed server-side. */
export interface ItemShipCheck {
  hsCode: string;
  category: string;
  confidence: HsConfidence;
  destination: string;
  verdict: ShipVerdict;
  checkedAt: string;
  /** CUSTOMER = checked in the form; AUTO = checked on submit; STAFF = run by the team. */
  source: 'CUSTOMER' | 'AUTO' | 'STAFF';
  review?: { status: 'CONFIRMED' | 'OVERRIDDEN'; verdict: ShipVerdict; note?: string; by: string; at: string };
}

/** The verdict the team works with: the staff review when there is one. */
export function effectiveVerdict(c: ItemShipCheck | undefined): ShipVerdict | undefined {
  return c ? (c.review?.verdict ?? c.verdict) : undefined;
}

/** One anonymous search, for Admin → Can I Ship → Search log. No personal data. */
export interface ShipCheckLogEntry {
  id: string;
  at: string;
  channel: 'PUBLIC' | 'SHOPPING_REQUEST' | 'EXPECTED_PACKAGE';
  /** What was searched (product text or page title), with e-mails and long numbers removed. */
  productText: string;
  source: 'TEXT' | 'URL';
  storeDomain?: string;
  destination: string;
  outcome: 'RESULT' | 'ALTERNATIVE_CHOSEN' | 'NEED_PRODUCT_NAME' | 'UNAVAILABLE';
  hsCode?: string;
  category?: string;
  confidence?: HsConfidence;
  verdict?: ShipVerdict;
  reviewReasons?: ShipCheckResult['reviewReasons'];
  cached?: boolean;
}
