/**
 * Approximate destination customs duty and import tax (Admin → Configuration → Customs duty estimates).
 *
 * RootsLocker does not charge these: the recipient pays them to the carrier or to customs when the parcel arrives
 * (unless the carrier's rate already includes them). Staff see an estimate in the shipping calculator, and customers
 * see one under the total of a shipping quotation, so nobody is surprised at the door.
 *
 * Every figure comes from an editable table, one row per destination: the duty-free and tax-free limits, the
 * VAT/GST rate, what the tax is worked out on, and a duty rate for each contents category below. The seed values
 * are researched approximations with a "last checked" date and a source; staff update them as rules change. Duty
 * rates really depend on each product's full tariff code and its origin paperwork, so the result is always shown as
 * an approximation, never as a charge.
 *
 * Amounts in INR are paise; amounts in the destination currency are major units (e.g. 12.5 = £12.50).
 */

/** Contents categories for duty purposes. Each groups Ship Check categories that are taxed alike. */
export const DUTY_CATEGORIES = [
  { id: 'food', label: 'Food & snacks (sweets, snacks, pickles, ready-to-eat)', food: true, shipCheck: ['milk_sweets', 'snacks_veg', 'pickles_veg', 'meat_egg', 'fish_dried'] },
  { id: 'spices_tea', label: 'Spices, tea, rice, grains & pulses', food: true, shipCheck: ['spices', 'tea', 'rice_grains_pulses', 'poppy_seeds', 'seeds_plants_fresh'] },
  { id: 'ghee', label: 'Ghee & dairy', food: true, shipCheck: ['dairy_ghee'] },
  { id: 'ayurvedic', label: 'Ayurvedic, herbal & medicines', food: false, shipCheck: ['ayurvedic_herbal', 'prescription_meds'] },
  { id: 'cosmetics', label: 'Cosmetics, skincare & perfume', food: false, shipCheck: ['cosmetics', 'perfume_attar'] },
  { id: 'clothing', label: 'Clothing & textiles (sarees, kurtas)', food: false, shipCheck: ['clothing'] },
  { id: 'jewellery', label: 'Jewellery', food: false, shipCheck: ['jewellery'] },
  { id: 'electronics', label: 'Electronics', food: false, shipCheck: ['electronics_battery', 'power_banks'] },
  { id: 'books', label: 'Books & printed matter', food: false, shipCheck: ['books'] },
  { id: 'handicrafts', label: 'Handicrafts, religious & decorative items', food: false, shipCheck: ['religious_metal', 'religious_seed', 'sandalwood', 'antiques', 'betel_gutkha'] },
  { id: 'other', label: 'Other goods', food: false, shipCheck: [] as string[] },
] as const;
export type DutyCategory = (typeof DUTY_CATEGORIES)[number]['id'];
export const DUTY_CATEGORY_IDS = DUTY_CATEGORIES.map((c) => c.id) as unknown as readonly [DutyCategory, ...DutyCategory[]];

export const dutyCategoryLabel = (id: string) => DUTY_CATEGORIES.find((c) => c.id === id)?.label ?? 'Other goods';

/** The duty category of a Ship Check category (e.g. "dairy_ghee" → "ghee"); "other" when unknown. */
export function dutyCategoryFor(shipCheckCategory?: string): DutyCategory {
  if (!shipCheckCategory) return 'other';
  return DUTY_CATEGORIES.find((c) => (c.shipCheck as readonly string[]).includes(shipCheckCategory))?.id ?? 'other';
}

export type DutyConfidence = 'GOOD' | 'FAIR' | 'LOW';

/** One destination's import rules. Money values are in `currency`, major units. */
export interface DutyRule {
  /** ISO 3166-1 alpha-2. */
  country: string;
  /** ISO 4217 code of the destination currency (thresholds and fees are in it). */
  currency: string;
  /** INR per 1 unit of `currency`, used when Configuration → Exchange rates has no rate for it. */
  inrPerUnit: number;
  /** Goods value at or below which no duty is due (0 = duty on every parcel). */
  dutyFreeUpTo: number;
  /** Goods value at or below which no import VAT/GST is due (0 = tax on every parcel). */
  taxFreeUpTo: number;
  /** Personal gifts worth at most this pay neither duty nor tax (absent = no gift allowance). */
  giftAllowance?: number;
  /** A flat duty per contents category when the goods are within `dutyFreeUpTo` (the EU's €3 per item line). */
  lowValueDutyPerLine?: number;
  /** Standard import VAT/GST (%). */
  taxPct: number;
  /** VAT/GST on food (%), when food is taxed at a reduced rate. */
  foodTaxPct?: number;
  /** What duty and tax are worked out on: the goods alone, or the goods plus shipping and insurance (CIF). */
  valueBasis: 'GOODS' | 'GOODS_AND_SHIPPING';
  /** Personal imports taxed on part of the price (Japan: 60% of the overseas retail price). Also used for the limits. */
  taxableValuePct?: number;
  /** Duty (%) per contents category; a category not listed uses `other`, else 0. */
  dutyPct: Partial<Record<DutyCategory, number>>;
  /** An extra duty (%) on every category (e.g. a US duty on products of India). */
  extraDutyPct?: number;
  /** Nothing is collected when duty and tax together come to less than this (Switzerland: CHF 5). */
  waiveIfTotalBelow?: number;
  /** A typical carrier clearance or collection fee, added only when duty or tax is due. */
  clearanceFee?: number;
  /** How far the rates can be trusted, shown to staff. */
  confidence: DutyConfidence;
  /** When someone last checked these values (YYYY-MM-DD). */
  lastChecked: string;
  sourceUrl?: string;
  /** Shown to staff with the estimate (what is not modelled, what to confirm). */
  note?: string;
}

export interface CustomsDutySettings {
  /** Show estimates in the staff shipping calculator. */
  enabled: boolean;
  /** Also show the estimate to customers under the total of a shipping quotation. */
  showOnQuotations: boolean;
  rules: DutyRule[];
}

const CHECKED = '2026-12-18';

/** EU members we ship to, with their standard and food VAT rates (%). */
const EU_VAT: Record<string, [number, number]> = {
  BE: [21, 6], FR: [20, 5.5], DE: [19, 7], IE: [23, 0], IT: [22, 10], LU: [17, 3],
  MT: [18, 0], NL: [21, 9], PL: [23, 5], ES: [21, 10], SE: [25, 6],
};

const euRule = (country: string): DutyRule => ({
  country, currency: 'EUR', inrPerUnit: 105,
  dutyFreeUpTo: 150, taxFreeUpTo: 0, giftAllowance: 45, lowValueDutyPerLine: 3,
  taxPct: EU_VAT[country]![0], foodTaxPct: EU_VAT[country]![1], valueBasis: 'GOODS_AND_SHIPPING',
  dutyPct: { food: 9, spices_tea: 0, ghee: 30, ayurvedic: 0, cosmetics: 0, clothing: 12, jewellery: 2.5, electronics: 0, books: 0, handicrafts: 3, other: 4 },
  confidence: 'FAIR', lastChecked: CHECKED,
  sourceUrl: 'https://trade.ec.europa.eu/access-to-markets/en/news/eu-applies-eu3-customs-duty-item-low-value-e-commerce-consignments',
  note: 'Since 1 July 2026 parcels up to €150 pay €3 duty per item line instead of the old duty relief. VAT is due on every parcel except personal gifts up to €45. Ghee duty is per kg in the tariff (about €2.31/kg), shown here as about 30%.',
});

const gccRule = (country: string, currency: string, inrPerUnit: number, dutyFreeUpTo: number, taxPct: number): DutyRule => ({
  country, currency, inrPerUnit, dutyFreeUpTo, taxFreeUpTo: taxPct ? dutyFreeUpTo : 0, taxPct, valueBasis: 'GOODS_AND_SHIPPING',
  dutyPct: { spices_tea: 0, other: 5 },
  confidence: 'FAIR', lastChecked: CHECKED,
  note: 'GCC common tariff: 5% on most goods, basic foodstuffs exempt. The duty-free limit is about USD 800 in local currency and still needs confirming with the carrier.',
});

/** Researched starting values (checked 18 Dec 2026). Edit them in Admin → Configuration as rules change. */
export const DEFAULT_DUTY_RULES: DutyRule[] = [
  {
    country: 'US', currency: 'USD', inrPerUnit: 90, dutyFreeUpTo: 0, taxFreeUpTo: 0, giftAllowance: 100, taxPct: 0, valueBasis: 'GOODS',
    dutyPct: { food: 10, spices_tea: 3, ghee: 10, ayurvedic: 0, cosmetics: 0, clothing: 16, jewellery: 6, electronics: 0, books: 0, handicrafts: 4, other: 5 },
    extraDutyPct: 10, confidence: 'LOW', lastChecked: CHECKED,
    sourceUrl: 'https://sendmyparcel.in/blog/us-customs-duty-parcels-from-india-2026/',
    note: 'No duty-free limit since the $800 de minimis was suspended (29 Aug 2025). Includes a 10% extra duty on most products of India (reported from 24 Jul 2026, not yet confirmed with CBP). US tariffs change often: confirm before quoting. No sales tax at the border.',
  },
  {
    country: 'GB', currency: 'GBP', inrPerUnit: 120, dutyFreeUpTo: 135, taxFreeUpTo: 0, giftAllowance: 39, taxPct: 20, foodTaxPct: 0, valueBasis: 'GOODS_AND_SHIPPING',
    dutyPct: { food: 8, spices_tea: 0, ghee: 10, ayurvedic: 0, cosmetics: 0, clothing: 12, jewellery: 2.5, electronics: 0, books: 0, handicrafts: 3, other: 4 },
    confidence: 'GOOD', lastChecked: CHECKED,
    sourceUrl: 'https://www.gov.uk/guidance/import-vat-and-customs-duty-on-gifts',
    note: 'No duty up to £135 (relief to be removed by 2028). 20% import VAT on every parcel except gifts up to £39; most food is zero-rated, but sweets and snacks pay 20%. Carriers add a fee for collecting VAT.',
  },
  ...Object.keys(EU_VAT).map(euRule),
  {
    country: 'CH', currency: 'CHF', inrPerUnit: 112, dutyFreeUpTo: 0, taxFreeUpTo: 0, taxPct: 8.1, foodTaxPct: 2.6, valueBasis: 'GOODS_AND_SHIPPING', waiveIfTotalBelow: 5,
    dutyPct: { food: 10, spices_tea: 0, ghee: 40, other: 0 },
    confidence: 'FAIR', lastChecked: CHECKED,
    sourceUrl: 'https://ch.ch/en/ordering-goods-abroad',
    note: 'No duty on industrial goods since 2024; food duties are charged per kg and vary. Nothing is collected when the tax is under CHF 5. Carriers charge a clearance fee.',
  },
  {
    country: 'CA', currency: 'CAD', inrPerUnit: 65, dutyFreeUpTo: 20, taxFreeUpTo: 20, giftAllowance: 60, taxPct: 13, foodTaxPct: 0, valueBasis: 'GOODS',
    dutyPct: { food: 10, spices_tea: 0, ghee: 15, ayurvedic: 0, cosmetics: 6.5, clothing: 18, jewellery: 8.5, electronics: 0, books: 0, handicrafts: 6.5, other: 6.5 },
    confidence: 'FAIR', lastChecked: CHECKED,
    sourceUrl: 'https://cbsa-asfc.gc.ca/import/courier/lvs-efv/prsn-eng.html',
    note: 'From India (outside CUSMA) only parcels up to CAD 20 are free; gifts up to CAD 60. Tax shown at 13% (Ontario HST); it is 5% GST in Alberta and up to 15% elsewhere. Basic groceries are zero-rated.',
  },
  {
    country: 'AU', currency: 'AUD', inrPerUnit: 59, dutyFreeUpTo: 1000, taxFreeUpTo: 1000, taxPct: 10, valueBasis: 'GOODS_AND_SHIPPING',
    dutyPct: { spices_tea: 0, books: 0, electronics: 0, other: 5 },
    confidence: 'GOOD', lastChecked: CHECKED,
    note: 'No duty or GST at the border up to AUD 1,000. Above it: 5% duty on most goods, 10% GST, and an import processing charge.',
  },
  {
    country: 'NZ', currency: 'NZD', inrPerUnit: 52, dutyFreeUpTo: 1000, taxFreeUpTo: 1000, taxPct: 15, valueBasis: 'GOODS_AND_SHIPPING',
    dutyPct: { clothing: 10, other: 5, spices_tea: 0, books: 0, electronics: 0 },
    confidence: 'FAIR', lastChecked: CHECKED,
    note: 'Nothing collected at the border up to NZD 1,000. Above it: duty, 15% GST and customs and biosecurity fees.',
  },
  {
    country: 'JP', currency: 'JPY', inrPerUnit: 0.58, dutyFreeUpTo: 10000, taxFreeUpTo: 10000, taxPct: 10, foodTaxPct: 8, valueBasis: 'GOODS_AND_SHIPPING', taxableValuePct: 60,
    dutyPct: { food: 15, spices_tea: 5, ghee: 35, ayurvedic: 0, cosmetics: 0, clothing: 10, jewellery: 5, electronics: 0, books: 0, handicrafts: 5, other: 5 },
    confidence: 'FAIR', lastChecked: CHECKED,
    sourceUrl: 'https://www.customs.go.jp/english/summary/tariff.htm',
    note: 'Personal imports are taxed on 60% of the price; free when that is ¥10,000 or less. Simplified duty rates for small parcels. Goods with an India origin certificate can be duty-free under the Japan–India agreement.',
  },
  {
    country: 'KR', currency: 'KRW', inrPerUnit: 0.062, dutyFreeUpTo: 200000, taxFreeUpTo: 200000, taxPct: 10, valueBasis: 'GOODS_AND_SHIPPING',
    dutyPct: { food: 8, spices_tea: 8, ghee: 40, cosmetics: 6.5, clothing: 13, electronics: 0, books: 0, other: 8 },
    confidence: 'FAIR', lastChecked: CHECKED,
    note: 'Personal parcels up to about USD 150 are cleared free. Above it: duty (8% on most goods) and 10% VAT. Food may need extra checks.',
  },
  { country: 'HK', currency: 'HKD', inrPerUnit: 11.6, dutyFreeUpTo: 0, taxFreeUpTo: 0, taxPct: 0, valueBasis: 'GOODS', dutyPct: { other: 0 }, confidence: 'GOOD', lastChecked: CHECKED, note: 'Free port: no duty or tax except on alcohol, tobacco and some fuels.' },
  {
    country: 'SG', currency: 'SGD', inrPerUnit: 70, dutyFreeUpTo: 0, taxFreeUpTo: 400, taxPct: 9, valueBasis: 'GOODS_AND_SHIPPING', dutyPct: { other: 0 },
    confidence: 'GOOD', lastChecked: CHECKED, note: 'No duty except alcohol and tobacco. 9% GST on air parcels over SGD 400.',
  },
  {
    country: 'MY', currency: 'MYR', inrPerUnit: 21.5, dutyFreeUpTo: 500, taxFreeUpTo: 500, taxPct: 10, foodTaxPct: 5, valueBasis: 'GOODS_AND_SHIPPING',
    dutyPct: { clothing: 20, food: 5, other: 5, books: 0, electronics: 0 },
    confidence: 'FAIR', lastChecked: CHECKED, note: 'Up to RM 500 nothing at the border (sellers registered for low-value goods tax charge 10%). Above it: duty and sales tax.',
  },
  gccRule('AE', 'AED', 24.5, 1000, 5),
  gccRule('SA', 'SAR', 24, 1000, 15),
  gccRule('BH', 'BHD', 239, 300, 10),
  gccRule('OM', 'OMR', 234, 300, 5),
  gccRule('QA', 'QAR', 24.7, 3000, 0),
  gccRule('KW', 'KWD', 293, 250, 0),
];

export const DEFAULT_CUSTOMS_DUTY: CustomsDutySettings = { enabled: true, showOnQuotations: true, rules: DEFAULT_DUTY_RULES };

export interface DutyContentLine {
  category: DutyCategory;
  /** Value of these goods (INR paise). */
  valueInr: number;
}

export interface DutyEstimateInput {
  country: string;
  contents: DutyContentLine[];
  /** The international shipping charge (INR paise), for destinations that tax goods plus shipping. */
  shippingInr?: number;
  insuranceInr?: number;
  /** Sent as a personal gift (gift allowances apply). */
  gift?: boolean;
  /** The carrier's rate already includes duties and taxes (DDP). */
  dutiesIncluded?: boolean;
}

export interface DutyEstimateLine {
  kind: 'DUTY' | 'TAX' | 'FEE';
  label: string;
  amountInr: number;
  /** In the destination currency, major units. */
  amountLocal: number;
}

export interface DutyEstimate {
  /** ESTIMATED: an amount is likely due. NONE_DUE: within a limit. INCLUDED: the carrier's price includes it. */
  status: 'ESTIMATED' | 'NONE_DUE' | 'INCLUDED' | 'NO_RULE' | 'NO_VALUE';
  country: string;
  currency?: string;
  inrPerUnit?: number;
  goodsValueInr: number;
  goodsValueLocal?: number;
  lines: DutyEstimateLine[];
  totalInr: number;
  totalLocal: number;
  /** Why (e.g. "Within the GBP 135 duty-free limit"), for staff and customers. */
  reasons: string[];
  confidence?: DutyConfidence;
  lastChecked?: string;
  sourceUrl?: string;
  note?: string;
}

export const DUTY_DISCLAIMER =
  'Approximate. Customs decide the final amount when the parcel arrives, and the recipient pays it to the carrier or customs. It is not charged by RootsLocker and not included in the total.';

const round2 = (n: number) => Math.round(n * 100) / 100;
const money = (currency: string, n: number) => `${currency} ${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

/**
 * The approximate duty, import tax and clearance fee for a parcel. `exchangeRates` is Configuration → Exchange rates
 * (INR per unit); a destination currency it does not have uses the rule's own `inrPerUnit`.
 */
export function estimateCustomsDuty(
  input: DutyEstimateInput,
  settings: Pick<CustomsDutySettings, 'rules'>,
  exchangeRates: Partial<Record<string, number>> = {},
): DutyEstimate {
  const country = input.country.toUpperCase();
  const contents = input.contents.filter((c) => c.valueInr > 0);
  const goodsValueInr = contents.reduce((s, c) => s + Math.round(c.valueInr), 0);
  const rule = settings.rules.find((r) => r.country.toUpperCase() === country);
  const empty = { country, goodsValueInr, lines: [], totalInr: 0, totalLocal: 0 };
  if (!rule) return { ...empty, status: 'NO_RULE', reasons: ['No customs duty rules are set up for this destination.'] };

  const rate = exchangeRates[rule.currency] && exchangeRates[rule.currency]! > 0 ? exchangeRates[rule.currency]! : rule.inrPerUnit;
  const toLocal = (paise: number) => paise / 100 / rate;
  const toInr = (local: number) => Math.round(local * rate * 100);
  const meta = {
    currency: rule.currency, inrPerUnit: rate, confidence: rule.confidence, lastChecked: rule.lastChecked,
    ...(rule.sourceUrl ? { sourceUrl: rule.sourceUrl } : {}), ...(rule.note ? { note: rule.note } : {}),
  };
  if (!goodsValueInr) return { ...empty, ...meta, status: 'NO_VALUE', reasons: ['Enter the value of the contents to estimate duty.'] };

  const goodsLocal = toLocal(goodsValueInr);
  const base = { ...empty, ...meta, goodsValueLocal: round2(goodsLocal) };
  if (input.dutiesIncluded) return { ...base, status: 'INCLUDED', reasons: ["The carrier's price includes duties and taxes."] };
  if (input.gift && rule.giftAllowance !== undefined && goodsLocal <= rule.giftAllowance) {
    return { ...base, status: 'NONE_DUE', reasons: [`A personal gift within the ${money(rule.currency, rule.giftAllowance)} gift allowance.`] };
  }

  const share = (rule.taxableValuePct ?? 100) / 100;
  const extras = rule.valueBasis === 'GOODS_AND_SHIPPING' ? toLocal(Math.max(0, input.shippingInr ?? 0) + Math.max(0, input.insuranceInr ?? 0)) : 0;
  const limitValue = goodsLocal * share;
  const customsValue = (goodsLocal + extras) * share;
  const reasons: string[] = [];
  const shareText = rule.taxableValuePct ? ` (${rule.taxableValuePct}% of the price)` : '';

  // Each category's share of the customs value, so shipping is spread over the goods in proportion to their value.
  const byCategory = new Map<DutyCategory, number>();
  for (const c of contents) byCategory.set(c.category, (byCategory.get(c.category) ?? 0) + c.valueInr);
  const parts = [...byCategory].map(([category, inr]) => {
    const value = customsValue * (inr / goodsValueInr);
    const pct = (rule.dutyPct[category] ?? rule.dutyPct.other ?? 0) + (rule.extraDutyPct ?? 0);
    const food = DUTY_CATEGORIES.find((d) => d.id === category)?.food ?? false;
    return { category, value, pct, taxPct: food && rule.foodTaxPct !== undefined ? rule.foodTaxPct : rule.taxPct };
  });

  let duty = 0;
  let dutyLabel = 'Customs duty';
  const dutyByPart = new Map<DutyCategory, number>();
  if (rule.dutyFreeUpTo > 0 && limitValue <= rule.dutyFreeUpTo) {
    if (rule.lowValueDutyPerLine) {
      duty = rule.lowValueDutyPerLine * parts.length;
      dutyLabel = `Customs duty (${money(rule.currency, rule.lowValueDutyPerLine)} × ${parts.length} item line${parts.length === 1 ? '' : 's'})`;
      for (const p of parts) dutyByPart.set(p.category, rule.lowValueDutyPerLine);
      reasons.push(`Within ${money(rule.currency, rule.dutyFreeUpTo)}${shareText}: flat duty per item line.`);
    } else {
      reasons.push(`Within the ${money(rule.currency, rule.dutyFreeUpTo)} duty-free limit${shareText}.`);
    }
  } else {
    for (const p of parts) {
      const d = (p.value * p.pct) / 100;
      dutyByPart.set(p.category, d);
      duty += d;
    }
    const pcts = [...new Set(parts.map((p) => p.pct))];
    if (duty > 0) dutyLabel = `Customs duty (${pcts.length === 1 ? `${pcts[0]}%` : 'by category'})`;
  }

  let tax = 0;
  const taxFree = rule.taxPct === 0 || (rule.taxFreeUpTo > 0 && limitValue <= rule.taxFreeUpTo);
  if (rule.taxPct > 0 && taxFree) reasons.push(`Within the ${money(rule.currency, rule.taxFreeUpTo)} tax-free limit${shareText}.`);
  if (!taxFree) for (const p of parts) tax += ((p.value + (dutyByPart.get(p.category) ?? 0)) * p.taxPct) / 100;
  const taxPcts = [...new Set(parts.map((p) => p.taxPct))];
  const taxLabel = `Import VAT/GST (${taxPcts.length === 1 ? `${taxPcts[0]}%` : taxPcts.map((t) => `${t}%`).join(' / ')})`;

  if (rule.waiveIfTotalBelow && duty + tax > 0 && duty + tax < rule.waiveIfTotalBelow) {
    reasons.push(`Under ${money(rule.currency, rule.waiveIfTotalBelow)}, so nothing is collected.`);
    duty = 0;
    tax = 0;
  }

  const lines: DutyEstimateLine[] = [];
  const push = (kind: DutyEstimateLine['kind'], label: string, local: number) => {
    if (local > 0) lines.push({ kind, label, amountLocal: round2(local), amountInr: toInr(local) });
  };
  push('DUTY', dutyLabel, duty);
  push('TAX', taxLabel, tax);
  if (duty + tax > 0 && rule.clearanceFee) push('FEE', 'Carrier clearance fee (typical)', rule.clearanceFee);
  const totalLocal = round2(lines.reduce((s, l) => s + l.amountLocal, 0));
  const totalInr = lines.reduce((s, l) => s + l.amountInr, 0);
  return { ...base, status: totalInr > 0 ? 'ESTIMATED' : 'NONE_DUE', lines, totalInr, totalLocal, reasons };
}
