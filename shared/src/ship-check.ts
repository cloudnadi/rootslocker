import type { BaseEntity } from './types';

/**
 * "Can I ship this?" — the rule engine shared by the public checker, the customer's shopping
 * list, expected packages and the admin.
 *
 * A product is classified into a 6-digit HS code and one of our categories. Three rule tables
 * are then searched for that category:
 *
 *   export  — India's export rules            (country = 'IN')
 *   import  — the destination's import rules  (country = destination; EU members fall back to 'EU')
 *   carrier — what our carriers refuse        (country = 'ALL')
 *
 * The strictest matching rule wins. Unverified rules always count as "needs review", a missing
 * import rule is "needs review", and a low-confidence classification is "needs review" — the
 * checker never says "allowed" just because nothing matched.
 */
export const SHIP_STATUSES = ['allowed', 'limited', 'needs_review', 'restricted', 'prohibited'] as const;
export type ShipStatus = (typeof SHIP_STATUSES)[number];

/** Higher is stricter: prohibited > restricted > needs_review > limited > allowed. */
export const SHIP_STATUS_SEVERITY: Record<ShipStatus, number> = { allowed: 0, limited: 1, needs_review: 2, restricted: 3, prohibited: 4 };
export const stricter = (a: ShipStatus, b: ShipStatus): ShipStatus => (SHIP_STATUS_SEVERITY[b] > SHIP_STATUS_SEVERITY[a] ? b : a);

export const SHIP_RULE_TYPES = ['export', 'import', 'carrier'] as const;
export type ShipRuleType = (typeof SHIP_RULE_TYPES)[number];
export const RESEARCH_CONFIDENCE = ['high', 'medium', 'low'] as const;
export type ResearchConfidence = (typeof RESEARCH_CONFIDENCE)[number];
export type HsConfidence = 'high' | 'medium' | 'low';

/** India export rules use 'IN'; carrier rules use 'ALL'; EU-wide import rules use 'EU'. */
export const SHIP_CHECK_ORIGIN = 'IN';
export const ALL_COUNTRIES = 'ALL';
export const EU_GROUP = 'EU';
/** The classifier's answer when no category fits. */
export const OTHER_CATEGORY = 'other';

export interface ShipCategory {
  id: string;
  name: string;
  /** 2, 4 or 6 digits. */
  hsPrefixes: string[];
}

export interface ShipDestination {
  /** ISO country code, or 'EU' for the European Union group. */
  code: string;
  name: string;
  active: boolean;
}

export interface ShipNotice {
  id: string;
  country: string;
  severity: 'info' | 'warning';
  text: string;
  sourceUrl?: string;
  verified: boolean;
  /** Shown to customers when active (verified or not — notices are warnings). */
  active: boolean;
  internalNotes?: string;
}

export interface ShipSource {
  key: string;
  url: string;
}

export interface MaxQuantity {
  value: number;
  unit: string;
}

export interface ShipRule extends BaseEntity {
  ruleType: ShipRuleType;
  country: string;
  category: string;
  status: ShipStatus;
  customerExplanation: string;
  /** Never shown to customers. */
  internalNotes?: string;
  sourceUrl?: string;
  researchConfidence: ResearchConfidence;
  maxQuantity?: MaxQuantity;
  verified: boolean;
  lastVerifiedDate?: string;
  verifiedBy?: string;
}

/** Rules are identified by type + country + category (one rule per combination). */
export const shipRuleId = (r: Pick<ShipRule, 'ruleType' | 'country' | 'category'>) => `${r.ruleType}.${r.country}.${r.category}`;

export const HS_PREFIX_PATTERN = /^\d{2}(\d{2}){0,2}$/;

/** Digits only; returns the 6-digit code or undefined when it is not one. */
export function normalizeHsCode(code: string): string | undefined {
  const digits = code.replace(/[\s.]/g, '');
  return /^\d{6}$/.test(digits) ? digits : undefined;
}

export interface HsSuggestion {
  hsCode: string;
  /** Plain-English category, e.g. "Ghee (clarified butter)". */
  description: string;
}

export interface HsClassification extends HsSuggestion {
  confidence: HsConfidence;
  alternatives: HsSuggestion[];
  /** One of our category ids, or 'other'. */
  category: string;
}

/**
 * Which of our categories a product belongs to: the customer's correction, else the classifier's
 * category, else the category with the most specific HS prefix match (6 → 4 → 2 digits). Equally
 * specific matches in several categories are all returned and the strictest result wins.
 */
export function resolveCategories(p: { hsCode?: string; classifierCategory?: string; override?: string; categories: readonly ShipCategory[] }): { categoryIds: string[]; basis: 'CUSTOMER' | 'CLASSIFIER' | 'HS_PREFIX' | 'NONE' } {
  const known = new Set(p.categories.map((c) => c.id));
  if (p.override && known.has(p.override)) return { categoryIds: [p.override], basis: 'CUSTOMER' };
  if (p.classifierCategory && p.classifierCategory !== OTHER_CATEGORY && known.has(p.classifierCategory)) return { categoryIds: [p.classifierCategory], basis: 'CLASSIFIER' };
  if (!p.hsCode) return { categoryIds: [], basis: 'NONE' };
  let best = 0;
  let ids: string[] = [];
  for (const c of p.categories) {
    const len = Math.max(0, ...c.hsPrefixes.filter((x) => HS_PREFIX_PATTERN.test(x) && p.hsCode!.startsWith(x)).map((x) => x.length));
    if (len > best) [best, ids] = [len, [c.id]];
    else if (len && len === best) ids.push(c.id);
  }
  return ids.length ? { categoryIds: ids, basis: 'HS_PREFIX' } : { categoryIds: [], basis: 'NONE' };
}

/** The import-rule countries for a destination, most specific first ('DE' then 'EU'). */
export function importCountries(destination: string, euMembers: readonly string[]): string[] {
  return euMembers.includes(destination) ? [destination, EU_GROUP] : [destination];
}

/** Matching rules of one type for one category; for import, a country rule overrides the EU rule. */
export function findRules(rules: readonly ShipRule[], ruleType: ShipRuleType, category: string, destination: string, euMembers: readonly string[]): ShipRule[] {
  const of = (country: string) => rules.filter((r) => r.ruleType === ruleType && r.country === country && r.category === category);
  if (ruleType === 'export') return of(SHIP_CHECK_ORIGIN);
  if (ruleType === 'carrier') return of(ALL_COUNTRIES);
  for (const country of importCountries(destination, euMembers)) {
    const found = of(country);
    if (found.length) return found;
  }
  return [];
}

/** A limit expressed per item ("pieces per item") can be compared with the quantity entered. */
export const isPieceLimit = (q?: MaxQuantity) => !!q && /piece|item|unit|pcs/i.test(q.unit);

export interface ShipRuleView {
  ruleId: string;
  version: number;
  ruleType: ShipRuleType;
  /** The rule's country: 'IN', the destination, 'EU' or 'ALL'. */
  country: string;
  category: string;
  status: ShipStatus;
  /** What this rule contributes: its status when verified, else needs_review. */
  effectiveStatus: ShipStatus;
  verified: boolean;
  customerExplanation: string;
  sourceUrl?: string;
  maxQuantity?: MaxQuantity;
  /** Set when a per-item limit is below the quantity entered. */
  quantityExceeded?: { limit: number; unit: string; quantity: number };
}

export type ShipReviewReason = 'LOW_CONFIDENCE' | 'NO_CATEGORY' | 'NO_IMPORT_RULE' | 'UNVERIFIED_RULE';

export interface ShipCheckResult {
  hsCode?: string;
  destination: string;
  categoryIds: string[];
  categoryBasis: ReturnType<typeof resolveCategories>['basis'];
  confidence: HsConfidence;
  quantity?: number;
  status: ShipStatus;
  reviewReasons: ShipReviewReason[];
  /** Every matching rule, grouped for display (India export, destination customs, carrier). */
  rules: { export: ShipRuleView[]; import: ShipRuleView[]; carrier: ShipRuleView[] };
  /** Rule ids and versions used — stored with saved results to detect stale checks. */
  ruleRefs: Array<{ id: string; version: number }>;
}

function view(r: ShipRule, quantity?: number): ShipRuleView {
  const exceeded = isPieceLimit(r.maxQuantity) && quantity !== undefined && quantity > r.maxQuantity!.value;
  return {
    ruleId: r.id, version: r.version, ruleType: r.ruleType, country: r.country, category: r.category, status: r.status,
    effectiveStatus: r.verified ? r.status : 'needs_review', verified: r.verified, customerExplanation: r.customerExplanation,
    sourceUrl: r.sourceUrl, maxQuantity: r.maxQuantity,
    ...(exceeded ? { quantityExceeded: { limit: r.maxQuantity!.value, unit: r.maxQuantity!.unit, quantity: quantity! } } : {}),
  };
}

/**
 * Combines every matching rule into one status. Strictest wins; unverified rules count as
 * needs_review; no import rule adds needs_review; low confidence (without a customer-chosen
 * category) makes the whole result needs_review. A quantity above a verified per-item limit
 * makes an otherwise "allowed" result "limited" — the item is never blocked for quantity.
 */
export function evaluateShipCheck(p: {
  hsCode?: string;
  destination: string;
  confidence: HsConfidence;
  classifierCategory?: string;
  categoryOverride?: string;
  quantity?: number;
  rules: readonly ShipRule[];
  categories: readonly ShipCategory[];
  euMembers: readonly string[];
}): ShipCheckResult {
  const { categoryIds, basis } = resolveCategories({ hsCode: p.hsCode, classifierCategory: p.classifierCategory, override: p.categoryOverride, categories: p.categories });
  const pick = (type: ShipRuleType) => categoryIds.flatMap((c) => findRules(p.rules, type, c, p.destination, p.euMembers)).map((r) => view(r, p.quantity));
  const groups = { export: pick('export'), import: pick('import'), carrier: pick('carrier') };
  const all = [...groups.export, ...groups.import, ...groups.carrier];

  const reviewReasons: ShipReviewReason[] = [];
  if (!categoryIds.length) reviewReasons.push('NO_CATEGORY');
  else if (!groups.import.length) reviewReasons.push('NO_IMPORT_RULE');
  if (all.some((r) => !r.verified)) reviewReasons.push('UNVERIFIED_RULE');
  const lowConfidence = p.confidence === 'low' && basis !== 'CUSTOMER';
  if (lowConfidence) reviewReasons.unshift('LOW_CONFIDENCE');

  let status: ShipStatus = all.reduce<ShipStatus>((s, r) => stricter(s, r.effectiveStatus), 'allowed');
  if (!groups.import.length) status = stricter(status, 'needs_review');
  if (status === 'allowed' && all.some((r) => r.verified && r.quantityExceeded)) status = 'limited';
  if (lowConfidence) status = 'needs_review';

  return {
    hsCode: p.hsCode, destination: p.destination, categoryIds, categoryBasis: basis, confidence: p.confidence, quantity: p.quantity,
    status, reviewReasons, rules: groups, ruleRefs: all.map((r) => ({ id: r.ruleId, version: r.version })),
  };
}

/**
 * Which kind of rule decided a "limited", "restricted" or "prohibited" result, so the headline can
 * name the real cause (India's export rules, the destination's customs rules or the carriers' rules)
 * instead of one generic sentence. When several kinds agree, the first a parcel meets wins:
 * export, then import, then carrier. `undefined` for allowed / needs_review results.
 */
export function decidingRuleType(result: Pick<ShipCheckResult, 'status' | 'rules'>): ShipRuleType | undefined {
  if (result.status !== 'limited' && result.status !== 'restricted' && result.status !== 'prohibited') return undefined;
  const decides = (r: ShipRuleView) => r.effectiveStatus === result.status || (result.status === 'limited' && r.verified && !!r.quantityExceeded);
  return SHIP_RULE_TYPES.find((type) => result.rules[type].some(decides));
}

/** Countries a customer can pick: every active destination except the EU group, plus EU members when 'EU' is active. */
export function selectableCountries(destinations: readonly ShipDestination[], euMembers: readonly string[]): string[] {
  const active = destinations.filter((d) => d.active);
  const codes = active.filter((d) => d.code !== EU_GROUP).map((d) => d.code);
  return [...new Set([...codes, ...(active.some((d) => d.code === EU_GROUP) ? euMembers : [])])];
}

/** Notices for a destination: its own and, for EU members, the EU's. */
export function noticesFor(notices: readonly ShipNotice[], destination: string, euMembers: readonly string[]): ShipNotice[] {
  const countries = importCountries(destination, euMembers);
  return notices.filter((n) => n.active && countries.includes(n.country));
}

export const SHIP_STATUS_EMOJI: Record<ShipStatus, string> = { allowed: '✅', limited: '⚠️', needs_review: '❓', restricted: '❌', prohibited: '❌' };
export const SHIP_STATUS_LABEL: Record<ShipStatus, string> = {
  allowed: 'Allowed',
  limited: 'Allowed, with limits',
  needs_review: 'We need to check this',
  restricted: 'Not shippable by RootsLocker',
  prohibited: 'Not allowed',
};
/**
 * What every screen says about a result, in four words. The headline of a result and the badge on a list item both come
 * from this, so a "can't ship" result never reads as "needs a check" and vice versa.
 */
export type ShipVerdict = 'ALLOWED' | 'LIMITS' | 'NEEDS_CHECK' | 'CANNOT_SHIP';
export const verdictOf = (s: ShipStatus): ShipVerdict => (s === 'allowed' ? 'ALLOWED' : s === 'limited' ? 'LIMITS' : s === 'needs_review' ? 'NEEDS_CHECK' : 'CANNOT_SHIP');

/** Statuses that mean the item cannot be shipped (shown as ❌). */
export const isNotShippable = (s?: ShipStatus) => s === 'prohibited' || s === 'restricted';

/** wa.me link with the product, HS code, destination and result prefilled. */
/** The enquiry text for a checker result, shared by the WhatsApp and email buttons. */
export function shipCheckEnquiryText(p: { product?: string; hsCode?: string; category?: string; destination?: string; status?: ShipStatus; quantity?: number }): string {
  return [
    'Hi RootsLocker, can you confirm whether I can ship this?',
    p.product ? `Product: ${p.product}${p.quantity ? ` × ${p.quantity}` : ''}` : undefined,
    p.category || p.hsCode ? `Category: ${[p.category, p.hsCode && `HS ${p.hsCode}`].filter(Boolean).join(' — ')}` : undefined,
    p.destination ? `Destination: ${p.destination}` : undefined,
    p.status ? `Checker result: ${SHIP_STATUS_EMOJI[p.status]} ${SHIP_STATUS_LABEL[p.status]}` : undefined,
  ]
    .filter(Boolean)
    .join('\n');
}

/** A mailto: link to the support address with the checker result filled in (for visitors who do not use WhatsApp). */
export function shipCheckEmailUrl(email: string, p: Parameters<typeof shipCheckEnquiryText>[0]): string {
  return `mailto:${email}?subject=${encodeURIComponent('Can I ship this?')}&body=${encodeURIComponent(shipCheckEnquiryText(p))}`;
}

export function shipCheckWhatsAppUrl(number: string, p: { product?: string; hsCode?: string; category?: string; destination?: string; status?: ShipStatus; quantity?: number }): string {
  const lines = [
    'Hi RootsLocker, can you confirm whether I can ship this?',
    p.product ? `Product: ${p.product}${p.quantity ? ` × ${p.quantity}` : ''}` : undefined,
    p.category || p.hsCode ? `Category: ${[p.category, p.hsCode && `HS ${p.hsCode}`].filter(Boolean).join(' — ')}` : undefined,
    p.destination ? `Destination: ${p.destination}` : undefined,
    p.status ? `Checker result: ${SHIP_STATUS_EMOJI[p.status]} ${SHIP_STATUS_LABEL[p.status]}` : undefined,
  ].filter(Boolean);
  return `https://wa.me/${number.replace(/\D/g, '')}?text=${encodeURIComponent(lines.join('\n'))}`;
}

/**
 * Saved on shopping-request items and expected packages (a summary; the shopping list stores the
 * full result). The status is always computed on the server.
 */
export interface ItemShipCheck {
  hsCode?: string;
  category: string;
  categoryName: string;
  confidence: HsConfidence;
  destination: string;
  status: ShipStatus;
  checkedAt: string;
  source: 'CUSTOMER' | 'AUTO' | 'STAFF';
  review?: { status: 'CONFIRMED' | 'OVERRIDDEN'; result: ShipStatus; note?: string; /** The note is shown to the customer only when this is true (off by default). */ noteForCustomer?: boolean; by: string; at: string };
}

/** What a customer may see of a check: staff notes stay internal unless staff switched "visible to customer" on. */
export function customerShipCheck<T extends ItemShipCheck | undefined>(check: T): T {
  if (!check?.review?.note || check.review.noteForCustomer) return check;
  const { note: _internal, ...review } = check.review;
  return { ...check, review } as T;
}

/** The placeholder code and category the checker uses when it could not classify a product. */
export const UNCLASSIFIED_HS_CODE = '999999';
export const isUnclassified = (c: Pick<ItemShipCheck, 'hsCode' | 'category'>) => !c.hsCode || c.hsCode === UNCLASSIFIED_HS_CODE || c.category === OTHER_CATEGORY;

/** The status the team works with: the staff review when there is one. */
export const effectiveStatus = (c: ItemShipCheck | undefined): ShipStatus | undefined => (c ? (c.review?.result ?? c.status) : undefined);

/** One anonymous search, for Admin → Search log. No personal data. */
export interface ShipCheckLogEntry {
  id: string;
  at: string;
  channel: 'PUBLIC' | 'SHOPPING_LIST' | 'SHOPPING_REQUEST' | 'EXPECTED_PACKAGE';
  /** What was searched (product text or page title), with e-mails and long numbers removed. */
  productText: string;
  source: 'TEXT' | 'URL';
  storeDomain?: string;
  destination: string;
  outcome: 'RESULT' | 'ALTERNATIVE_CHOSEN' | 'NEED_PRODUCT_NAME' | 'UNAVAILABLE';
  hsCode?: string;
  category?: string;
  confidence?: HsConfidence;
  status?: ShipStatus;
  reviewReasons?: ShipReviewReason[];
  cached?: boolean;
}

/** A product on the customer's shopping list, with its latest check. */
export interface ShoppingListItem extends BaseEntity {
  userId: string;
  productName: string;
  productUrl?: string;
  notes?: string;
  quantity: number;
  /** A category the customer chose because the suggestion looked wrong. */
  categoryOverride?: string;
  checkState: 'PENDING' | 'DONE' | 'UNAVAILABLE';
  /** True when a rule used by the check was edited since; a re-check is queued. */
  stale: boolean;
  check?: {
    destination: string;
    hsCode?: string;
    description?: string;
    confidence: HsConfidence;
    classifierCategory?: string;
    alternatives: HsSuggestion[];
    result: ShipCheckResult;
    checkedAt: string;
  };
  /** Set once the item has been sent in a shopping request. */
  requestedIn?: { requestId: string; requestNumber: string; at: string };
  /** Staff review for "needs review" items in requested lists. */
  staffReview?: { result: ShipStatus; note?: string; by: string; at: string };
}

/** The shape of rootslocker_seed_rules.json — also used for admin import/export. */
export interface ShipCheckDataset {
  meta: { generated?: string; note?: string; destinations: Record<string, string>; eu_members: string[] };
  sources: Record<string, string>;
  categories: Array<{ id: string; name: string; hs_prefixes: string[] }>;
  country_notices: Array<{ country: string; severity: 'info' | 'warning'; text: string; source_url: string | null; verified: boolean; internal_notes: string; active?: boolean }>;
  rules: Array<{
    rule_type: ShipRuleType; country: string; category: string; status: ShipStatus; customer_explanation: string; internal_notes: string;
    source_url: string | null; research_confidence: ResearchConfidence; max_quantity: MaxQuantity | null; verified: boolean; last_verified_date: string | null;
    verified_by?: string | null;
  }>;
}
