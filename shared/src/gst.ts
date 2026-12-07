import { countryLabel } from './countries';
import type { QuotationLineCode } from './types';

/**
 * GST tax invoices. Everything here is pure, so the rules can be tested without a database:
 * the tax split (CGST + SGST, IGST or zero-rated export), numbering, GSTIN checks and amounts in words.
 *
 * The rates, SAC codes and export treatment come from the administrator's GST settings. The defaults are a
 * starting point to be confirmed with the company's tax adviser, not tax advice.
 */

export interface GstSettings {
  /** The company's GSTIN. Invoices cannot be issued until it is set. */
  gstin: string;
  /** Two-digit GST state code of the registered place of business (e.g. "32" for Kerala). */
  stateCode: string;
  /** Invoice number prefix, 1-3 letters or digits (an invoice number may be at most 16 characters). */
  invoicePrefix: string;
  /** GST rate (%) used for any line without its own rate below. */
  defaultRatePct: number;
  /** Rate (%) by quotation line type; 0 means nil-rated or exempt. */
  rateByCode: Partial<Record<QuotationLineCode, number>>;
  /** SAC/HSN code printed per line type; `DEFAULT` is used for the rest. Older setting: `sacByKind` and the adviser's defaults come first. */
  sacByCode: Partial<Record<QuotationLineCode | 'DEFAULT', string>>;
  /** SAC/HSN code per kind of charge (overrides DEFAULT_SAC_BY_KIND); e.g. the hamper HSN for GOODS. */
  sacByKind?: Partial<Record<ChargeKind, string>>;
  /** Services to customers outside India are shown as zero-rated exports (under a Letter of Undertaking). */
  exportZeroRated: boolean;
  /** LUT reference printed on zero-rated export invoices. */
  lutNumber?: string;
  /** Free text printed at the bottom of every invoice (bank details, declaration, terms). */
  invoiceNotes?: string;
  /**
   * Which kinds of charge GST is charged on (admin switches). Absent (older saved settings) = DEFAULT_GST_APPLY_TO.
   * Used by the shipping calculator, quotation tax lines and tax invoices alike.
   */
  applyTo?: GstApplyTo;
}

/** The kinds of charge an admin can switch GST on or off for. */
export interface GstApplyTo {
  /** RootsLocker's own fees: personal shopping fee, receiving and shipping handling fees, forwarding, repacking, storage, other charges. */
  serviceCharges: boolean;
  /** The international carrier's charge (e.g. India Post, FedEx), fuel surcharge included. */
  carrierCharges: boolean;
  /** Domestic courier charges within India (seller to our address). */
  domesticShipping: boolean;
  /** Goods RootsLocker sells (Shop products, hampers). Personal Shopper product costs are pure agent reimbursements, never taxed. */
  productPrice: boolean;
}

export type GstCategory = keyof GstApplyTo;

export const GST_CATEGORIES: readonly GstCategory[] = ['serviceCharges', 'carrierCharges', 'domesticShipping', 'productPrice'];

/** Which switch each quotation line type follows. A discount reduces our fees, so it follows the service charges. */
export const GST_CATEGORY_OF: Record<Exclude<QuotationLineCode, 'TAX'>, GstCategory> = {
  SERVICE_FEE: 'serviceCharges',
  HANDLING: 'serviceCharges',
  PACKAGING: 'serviceCharges',
  STORAGE: 'serviceCharges',
  OTHER: 'serviceCharges',
  DISCOUNT: 'serviceCharges',
  INTERNATIONAL_SHIPPING: 'carrierCharges',
  DOMESTIC_SHIPPING: 'domesticShipping',
  PRODUCT: 'productPrice',
  PRICE_ADJUSTMENT: 'productPrice',
};

/**
 * Defaults (tax adviser, Dec 2026): GST on our fees, the carrier charge (taxable in full) and domestic courier charges,
 * and on goods we sell (Shop, hampers; their prices include it, so it is taken out, not added). A Personal Shopper
 * product cost is a pure agent reimbursement and never carries GST, whatever the switches say.
 */
export const DEFAULT_GST_APPLY_TO: GstApplyTo = { serviceCharges: true, carrierCharges: true, domesticShipping: true, productPrice: true };

/**
 * The two GST treatments an admin can pick in one step (Admin → Configuration → GST), while the tax adviser confirms
 * which applies. Each sets the service, carrier and domestic-shipping switches; the product-price switch is separate
 * (shop prices already include GST) and neither treatment changes it.
 * - SERVICES_ONLY: GST on RootsLocker's own fees only; carrier and domestic courier charges are passed on without GST.
 * - TOTAL_COST: GST on the whole shipping cost: our fees, the carrier's charge and domestic courier charges.
 */
export const GST_TREATMENTS = ['SERVICES_ONLY', 'TOTAL_COST'] as const;
export type GstTreatment = (typeof GST_TREATMENTS)[number];

export const GST_TREATMENT_SWITCHES: Record<GstTreatment, Omit<GstApplyTo, 'productPrice'>> = {
  SERVICES_ONLY: { serviceCharges: true, carrierCharges: false, domesticShipping: false },
  TOTAL_COST: { serviceCharges: true, carrierCharges: true, domesticShipping: true },
};

/** Which treatment the switches match, or CUSTOM when they match neither. */
export function gstTreatmentOf(a: GstApplyTo): GstTreatment | 'CUSTOM' {
  return GST_TREATMENTS.find((t) => {
    const w = GST_TREATMENT_SWITCHES[t];
    return a.serviceCharges === w.serviceCharges && a.carrierCharges === w.carrierCharges && a.domesticShipping === w.domesticShipping;
  }) ?? 'CUSTOM';
}

/** The switches with a treatment applied (the product-price switch is kept). */
export function withGstTreatment(a: GstApplyTo, t: GstTreatment): GstApplyTo {
  return { ...a, ...GST_TREATMENT_SWITCHES[t] };
}

/** The GST switches in effect (older saved settings without them use the defaults). */
export function gstApplyTo(g?: Pick<GstSettings, 'applyTo'>): GstApplyTo {
  return { ...DEFAULT_GST_APPLY_TO, ...(g?.applyTo ?? {}) };
}

/** What the shipping calculator taxes, as a key for customer text: our fees and the shipping charge, only one of them, or nothing. */
export function gstShippingScope(a: Pick<GstApplyTo, 'serviceCharges' | 'carrierCharges'>): 'all' | 'serviceOnly' | 'carrierOnly' | 'none' {
  if (a.serviceCharges && a.carrierCharges) return 'all';
  if (a.serviceCharges) return 'serviceOnly';
  if (a.carrierCharges) return 'carrierOnly';
  return 'none';
}

/** Whether GST is charged on a line of this type. */
export function gstApplies(g: Pick<GstSettings, 'applyTo'> | undefined, code: QuotationLineCode): boolean {
  if (code === 'TAX') return false;
  return gstApplyTo(g)[GST_CATEGORY_OF[code]];
}

/** The GST rate (%) for a line type: 0 when its kind of charge is switched off, else its own rate or the default. */
export function gstRateFor(g: Pick<GstSettings, 'applyTo' | 'rateByCode' | 'defaultRatePct'>, code: QuotationLineCode): number {
  return gstApplies(g, code) ? (g.rateByCode[code] ?? g.defaultRatePct) : 0;
}

/** Suggested starting values; confirm the SAC codes, rates and export treatment with your tax adviser. */
export const DEFAULT_GST: GstSettings = {
  gstin: '',
  stateCode: '',
  invoicePrefix: 'RL',
  defaultRatePct: 18,
  rateByCode: {},
  sacByCode: { DEFAULT: '998599', DOMESTIC_SHIPPING: '996812', INTERNATIONAL_SHIPPING: '996812' },
  exportZeroRated: true,
  applyTo: DEFAULT_GST_APPLY_TO,
};

export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Format and check-digit validation of a GSTIN. */
export function isValidGstin(gstin: string): boolean {
  if (!GSTIN_PATTERN.test(gstin)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = GSTIN_CHARS.indexOf(gstin[i]!);
    const product = v * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(product / 36) + (product % 36);
  }
  const check = GSTIN_CHARS[(36 - (sum % 36)) % 36];
  return check === gstin[14];
}

/** Whether invoices can be issued: a valid GSTIN and a state code. */
export function gstReady(g: Pick<GstSettings, 'gstin' | 'stateCode'>): boolean {
  return isValidGstin(g.gstin) && /^\d{2}$/.test(g.stateCode) && g.gstin.slice(0, 2) === g.stateCode;
}

/** GST state and union territory codes. */
export const GST_STATES: { code: string; name: string }[] = [
  { code: '01', name: 'Jammu and Kashmir' }, { code: '02', name: 'Himachal Pradesh' }, { code: '03', name: 'Punjab' }, { code: '04', name: 'Chandigarh' },
  { code: '05', name: 'Uttarakhand' }, { code: '06', name: 'Haryana' }, { code: '07', name: 'Delhi' }, { code: '08', name: 'Rajasthan' },
  { code: '09', name: 'Uttar Pradesh' }, { code: '10', name: 'Bihar' }, { code: '11', name: 'Sikkim' }, { code: '12', name: 'Arunachal Pradesh' },
  { code: '13', name: 'Nagaland' }, { code: '14', name: 'Manipur' }, { code: '15', name: 'Mizoram' }, { code: '16', name: 'Tripura' },
  { code: '17', name: 'Meghalaya' }, { code: '18', name: 'Assam' }, { code: '19', name: 'West Bengal' }, { code: '20', name: 'Jharkhand' },
  { code: '21', name: 'Odisha' }, { code: '22', name: 'Chhattisgarh' }, { code: '23', name: 'Madhya Pradesh' }, { code: '24', name: 'Gujarat' },
  { code: '26', name: 'Dadra and Nagar Haveli and Daman and Diu' }, { code: '27', name: 'Maharashtra' }, { code: '29', name: 'Karnataka' }, { code: '30', name: 'Goa' },
  { code: '31', name: 'Lakshadweep' }, { code: '32', name: 'Kerala' }, { code: '33', name: 'Tamil Nadu' }, { code: '34', name: 'Puducherry' },
  { code: '35', name: 'Andaman and Nicobar Islands' }, { code: '36', name: 'Telangana' }, { code: '37', name: 'Andhra Pradesh' }, { code: '38', name: 'Ladakh' },
];

const STATE_ALIASES: Record<string, string> = {
  orissa: '21', pondicherry: '34', 'new delhi': '07', 'nct of delhi': '07', 'delhi ncr': '07', uttaranchal: '05', bengal: '19', 'j&k': '01', 'jammu & kashmir': '01',
  'dadra and nagar haveli': '26', 'daman and diu': '26', 'andaman & nicobar islands': '35', telengana: '36',
};

/** The GST state code for a state name as people type it ("kerala", "Tamil Nadu"), or undefined. */
export function stateCodeFromName(name?: string): string | undefined {
  const n = (name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!n) return undefined;
  if (/^\d{2}$/.test(n) && GST_STATES.some((s) => s.code === n)) return n;
  return GST_STATES.find((s) => s.name.toLowerCase() === n)?.code ?? STATE_ALIASES[n];
}

export const stateNameFromCode = (code?: string) => GST_STATES.find((s) => s.code === code)?.name;

/** Indian financial year of a date, as "2026-27" (April to March). */
export function financialYear(d: Date): string {
  const ist = new Date(d.getTime() + 5.5 * 3_600_000);
  const y = ist.getUTCFullYear();
  const start = ist.getUTCMonth() >= 3 ? y : y - 1;
  return `${start}-${String(start + 1).slice(2)}`;
}

/**
 * "RL/26-27/D/00001" (domestic) or "RL/26-27/E/00001" (export under LUT); "RL/26-27/000042" without a series (invoices
 * before Dec 2026); credit notes "RL/26-27/CN/0001", continuing "RL/26-27/CN/A001" after 9999. At most 16 characters, letters, digits, "/" and "-" only, as GST requires: the sequence takes the
 * digits the prefix leaves.
 */
export function formatInvoiceNumber(prefix: string, fy: string, sequence: number, series?: InvoiceSeries | 'CN'): string {
  const [a, b] = fy.split('-');
  const head = `${prefix}/${a!.slice(2)}-${b}/${series ? `${series}/` : ''}`;
  const width = series ? Math.max(1, 16 - head.length) : 6;
  // Credit notes: 0001 to 9999, then the letter series A001 to A999, B001 to B999 and so on, keeping to 16 characters.
  if (series === 'CN' && width > 1 && sequence >= 10 ** width) {
    const perLetter = 10 ** (width - 1) - 1;
    const n = sequence - 10 ** width;
    const letter = String.fromCharCode(65 + Math.floor(n / perLetter));
    if (letter > 'Z') throw new Error('Credit note numbers for this financial year are used up');
    return `${head}${letter}${String((n % perLetter) + 1).padStart(width - 1, '0')}`;
  }
  return `${head}${String(sequence).padStart(width, '0')}`;
}

/** How a whole invoice is taxed. MIXED: its lines have different places of supply (e.g. storage in Kerala and an export). */
export type SupplyType = 'EXPORT' | 'INTRA_STATE' | 'INTER_STATE' | 'MIXED';

/**
 * How one invoice line is taxed:
 * - INTRA_STATE: CGST + SGST (place of supply in the supplier's state, Kerala).
 * - INTER_STATE: IGST (place of supply in another Indian state, or an export on which IGST is paid).
 * - EXPORT: zero-rated export under a Letter of Undertaking, no GST.
 * - PURE_AGENT: a reimbursement of what was paid on the customer's behalf (Personal Shopper product cost), outside GST.
 * - NOT_TAXED: no GST: a discount, or a kind of charge the admin switched GST off for.
 */
export type LineTaxStatus = 'INTRA_STATE' | 'INTER_STATE' | 'EXPORT' | 'PURE_AGENT' | 'NOT_TAXED';

/**
 * What a charge is, for GST. It decides the line's place of supply and its SAC code (tax adviser's guidance, Dec 2026).
 * Worked out from the quotation line type and, for the types that hold several services, the line's wording.
 */
export const CHARGE_KINDS = [
  'PERSONAL_SHOPPING_FEE',
  'FORWARDING',
  'SHIPPING_HANDLING',
  'RECEIVING',
  'REPACKING',
  'FRAGILE_PROTECTION',
  'GIFT_PREPARATION',
  'STORAGE',
  'CARRIER',
  'DOMESTIC_COURIER',
  'PURE_AGENT',
  'GOODS',
  'OTHER',
  'DISCOUNT',
] as const;
export type ChargeKind = (typeof CHARGE_KINDS)[number];

export const CHARGE_KIND_LABELS: Record<ChargeKind, string> = {
  PERSONAL_SHOPPING_FEE: 'Personal Shopper fee',
  FORWARDING: 'Forwarding & consolidation',
  SHIPPING_HANDLING: 'Shipping handling fee',
  RECEIVING: 'Receiving fee',
  REPACKING: 'Repacking / seller-box removal',
  FRAGILE_PROTECTION: 'Fragile item protection',
  GIFT_PREPARATION: 'Gift preparation',
  STORAGE: 'Storage',
  CARRIER: 'International carrier charge',
  DOMESTIC_COURIER: 'Domestic courier (India)',
  PURE_AGENT: 'Product cost (Personal Shopper, pure agent)',
  GOODS: 'Goods we sell (Shop, hampers)',
  OTHER: 'Other charges / concierge',
  DISCOUNT: 'Discounts and credit',
};

/**
 * Where each kind of charge is supplied (IGST Act s.13 for services to customers abroad, s.12 inside India):
 * - SUPPLIER: performed on goods at our hub in Kerala (s.13(3)(a)): always CGST + SGST, even for customers abroad.
 * - CUSTOMER: the customer's location (s.13(2) / s.12(2)): export abroad, CGST + SGST in Kerala, IGST in another state.
 * - CARRIER: transport of goods; abroad an export, an unregistered Indian customer CGST + SGST (goods handed over
 *   in Kerala, s.12(8)), a registered one in another state IGST.
 * - GOODS: a sale of goods, by delivery address: export of goods, CGST + SGST in Kerala, IGST elsewhere.
 * - PURE_AGENT: outside GST.  NONE: no GST (discounts).
 */
export type PlaceRule = 'SUPPLIER' | 'CUSTOMER' | 'CARRIER' | 'GOODS' | 'PURE_AGENT' | 'NONE';

export const PLACE_RULE_OF: Record<ChargeKind, PlaceRule> = {
  PERSONAL_SHOPPING_FEE: 'CUSTOMER',
  FORWARDING: 'CUSTOMER',
  SHIPPING_HANDLING: 'CUSTOMER',
  // Not covered by the adviser's memo: receiving a parcel and "other" (concierge) tasks are done on goods at the hub,
  // so they are taxed in Kerala, the choice that never under-charges GST.
  RECEIVING: 'SUPPLIER',
  REPACKING: 'SUPPLIER',
  FRAGILE_PROTECTION: 'SUPPLIER',
  GIFT_PREPARATION: 'SUPPLIER',
  STORAGE: 'SUPPLIER',
  CARRIER: 'CARRIER',
  // Not covered by the memo: the seller-to-hub courier is part of the forwarding / shopping service, so it follows the customer.
  DOMESTIC_COURIER: 'CUSTOMER',
  PURE_AGENT: 'PURE_AGENT',
  GOODS: 'GOODS',
  OTHER: 'SUPPLIER',
  DISCOUNT: 'NONE',
};

/** SAC / HSN codes from the tax adviser. Goods have no default: enter the hamper HSN (highest-rate item) in Admin → GST. */
export const DEFAULT_SAC_BY_KIND: Record<ChargeKind, string> = {
  PERSONAL_SHOPPING_FEE: '998599',
  FORWARDING: '996799',
  SHIPPING_HANDLING: '996799',
  RECEIVING: '996799',
  REPACKING: '998540',
  FRAGILE_PROTECTION: '998540',
  GIFT_PREPARATION: '998540',
  STORAGE: '996729',
  CARRIER: '996812',
  DOMESTIC_COURIER: '996812',
  PURE_AGENT: '',
  GOODS: '',
  OTHER: '998599',
  DISCOUNT: '',
};

/** Wording of the Personal Shopper product line on a tax invoice (pure agent reimbursement, no mark-up). */
export const PURE_AGENT_LABEL = 'Pure agent reimbursement (product cost, as per seller invoice)';

/** The pure agent wording, with the item names when the line has them (not the generic quotation wording). */
const pureAgentDescription = (d: string) => (/^product price\b/i.test(d.trim()) || !d.trim() ? PURE_AGENT_LABEL : `${PURE_AGENT_LABEL}: ${d}`);

export interface TaxInputLine {
  code: QuotationLineCode;
  description: string;
  /** INR minor units (paise), as quoted and paid. Negative for discounts. */
  amount: number;
  /** What the charge is, when the caller knows; otherwise worked out from the code and wording. */
  kind?: ChargeKind;
}

/** Where the customer is (address on record), and where goods sold are delivered. */
export interface CustomerLocation {
  /** ISO country code. */
  country: string;
  /** GST state code, for a customer in India. */
  stateCode?: string;
  /** The customer's GSTIN, when they are GST-registered. */
  gstin?: string;
}

export interface TaxContext {
  customer: CustomerLocation;
  /** Product lines are goods RootsLocker sells (Shop, hampers), not products bought for the customer (Personal Shopper). */
  goods?: boolean;
  /** Where goods sold are delivered (a hamper's recipient); the customer's location when absent. */
  deliveryTo?: CustomerLocation;
}

export interface InvoiceLine {
  description: string;
  sac: string;
  /** INR paise before tax. */
  taxableValue: number;
  ratePct: number;
  cgst: number;
  sgst: number;
  igst: number;
  /** taxableValue + cgst + sgst + igst. */
  total: number;
  /** How this line is taxed (absent on invoices issued before per-line treatment, Dec 2026). */
  taxStatus?: LineTaxStatus;
  /** This line's place of supply, e.g. "32-Kerala" or "96-Other Countries (Japan)"; empty for lines outside GST. */
  placeOfSupply?: string;
}

export interface InvoiceTotals {
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  total: number;
}

/** How the tax was worked out, printed on the invoice's audit trail. */
export type TaxBasis = 'QUOTATION_TAX_LINES' | 'INCLUSIVE_RATES' | 'ZERO_RATED_EXPORT';

export interface TaxResult {
  lines: InvoiceLine[];
  totals: InvoiceTotals;
  basis: TaxBasis;
  /** The invoice as a whole: one supply type, or MIXED. */
  supply: SupplyType;
  /** The invoice's place of supply, or "Per line" when the lines differ. */
  placeOfSupply: string;
  /** Invoice series: E when any line is a zero-rated export under LUT, else D (domestic). */
  series: InvoiceSeries;
}

export type InvoiceSeries = 'D' | 'E';

/** Sends `tax` to CGST + SGST (halves, SGST takes the odd paisa) or IGST by the line's status; nothing otherwise. */
function split(tax: number, status: LineTaxStatus) {
  if (status === 'INTRA_STATE') {
    const cgst = Math.floor(tax / 2);
    return { cgst, sgst: tax - cgst, igst: 0 };
  }
  return { cgst: 0, sgst: 0, igst: tax };
}

/** What a line is for GST, from its type and wording (the pricing rules' labels) when the caller did not say. */
export function chargeKindOf(line: Pick<TaxInputLine, 'code' | 'description' | 'kind'>, goods = false): ChargeKind {
  if (line.kind) return line.kind;
  const d = line.description.toLowerCase();
  switch (line.code) {
    case 'SERVICE_FEE':
      return 'PERSONAL_SHOPPING_FEE';
    case 'HANDLING':
      return /shipping/.test(d) ? 'SHIPPING_HANDLING' : 'RECEIVING';
    case 'PACKAGING':
      if (/forwarding|consolidat/.test(d)) return 'FORWARDING';
      if (/fragile/.test(d)) return 'FRAGILE_PROTECTION';
      if (/gift/.test(d)) return 'GIFT_PREPARATION';
      return 'REPACKING';
    case 'STORAGE':
      return 'STORAGE';
    case 'INTERNATIONAL_SHIPPING':
      return 'CARRIER';
    case 'DOMESTIC_SHIPPING':
      return 'DOMESTIC_COURIER';
    case 'PRODUCT':
    case 'PRICE_ADJUSTMENT':
      return goods ? 'GOODS' : 'PURE_AGENT';
    case 'DISCOUNT':
    case 'TAX':
      return 'DISCOUNT';
    default:
      return 'OTHER';
  }
}

/** Which admin switch (Admin → GST) a kind of charge follows. */
const SWITCH_OF: Record<ChargeKind, GstCategory | undefined> = {
  PERSONAL_SHOPPING_FEE: 'serviceCharges',
  FORWARDING: 'serviceCharges',
  SHIPPING_HANDLING: 'serviceCharges',
  RECEIVING: 'serviceCharges',
  REPACKING: 'serviceCharges',
  FRAGILE_PROTECTION: 'serviceCharges',
  GIFT_PREPARATION: 'serviceCharges',
  STORAGE: 'serviceCharges',
  OTHER: 'serviceCharges',
  CARRIER: 'carrierCharges',
  DOMESTIC_COURIER: 'domesticShipping',
  GOODS: 'productPrice',
  PURE_AGENT: undefined,
  DISCOUNT: undefined,
};

const isAbroad = (c: CustomerLocation) => c.country.toUpperCase() !== 'IN';
const sameState = (c: CustomerLocation, supplierStateCode: string) => !!c.stateCode && c.stateCode === supplierStateCode;

/** India or abroad, by state: the status of a supply whose place of supply is `where`. Unknown Indian state = IGST (safe default). */
function byLocation(where: CustomerLocation, g: Pick<GstSettings, 'stateCode' | 'exportZeroRated'>): LineTaxStatus {
  if (isAbroad(where)) return g.exportZeroRated ? 'EXPORT' : 'INTER_STATE';
  return sameState(where, g.stateCode) ? 'INTRA_STATE' : 'INTER_STATE';
}

/** How one kind of charge is taxed for this customer. */
export function lineTaxStatus(kind: ChargeKind, ctx: TaxContext, g: Pick<GstSettings, 'stateCode' | 'exportZeroRated' | 'applyTo'>): LineTaxStatus {
  const rule = PLACE_RULE_OF[kind];
  if (rule === 'PURE_AGENT') return 'PURE_AGENT';
  if (rule === 'NONE') return 'NOT_TAXED';
  let status: LineTaxStatus;
  if (rule === 'SUPPLIER') status = 'INTRA_STATE';
  else if (rule === 'CUSTOMER') status = byLocation(ctx.customer, g);
  else if (rule === 'GOODS') status = byLocation(ctx.deliveryTo ?? ctx.customer, g);
  else if (isAbroad(ctx.customer)) status = g.exportZeroRated ? 'EXPORT' : 'INTER_STATE';
  // Carrier inside India: handed over to the customer in Kerala unless they are GST-registered elsewhere.
  else status = ctx.customer.gstin && ctx.customer.gstin.slice(0, 2) !== g.stateCode ? 'INTER_STATE' : 'INTRA_STATE';
  // An export stays an export (zero-rated) whatever the switches; a taxable line the admin switched off has no GST.
  const sw = SWITCH_OF[kind];
  if (status !== 'EXPORT' && sw && !gstApplyTo(g)[sw]) return 'NOT_TAXED';
  return status;
}

export const isTaxed = (s: LineTaxStatus) => s === 'INTRA_STATE' || s === 'INTER_STATE';

export function sacForKind(g: Pick<GstSettings, 'sacByKind' | 'sacByCode'>, kind: ChargeKind, code: QuotationLineCode): string {
  return g.sacByKind?.[kind] || DEFAULT_SAC_BY_KIND[kind] || (kind === 'DISCOUNT' || kind === 'PURE_AGENT' ? '' : g.sacByCode[code] || g.sacByCode.DEFAULT || '');
}

/** "32-Kerala", "27-Maharashtra" or "96-Other Countries (Japan)" for a line, "" for lines outside GST. */
export function placeOfSupplyLabel(status: LineTaxStatus, kind: ChargeKind, ctx: TaxContext, supplierStateCode: string): string {
  if (status === 'PURE_AGENT' || status === 'NOT_TAXED') return '';
  const rule = PLACE_RULE_OF[kind];
  if (status === 'INTRA_STATE') return `${supplierStateCode}-${stateNameFromCode(supplierStateCode) ?? ''}`;
  const where = rule === 'GOODS' ? (ctx.deliveryTo ?? ctx.customer) : ctx.customer;
  if (isAbroad(where)) return `96-Other Countries (${countryLabel(where.country)})`;
  if (rule === 'CARRIER' && ctx.customer.gstin) return `${ctx.customer.gstin.slice(0, 2)}-${stateNameFromCode(ctx.customer.gstin.slice(0, 2)) ?? ''}`;
  return where.stateCode ? `${where.stateCode}-${stateNameFromCode(where.stateCode) ?? ''}` : 'India (state not known)';
}

/**
 * The tax for what a customer paid, line by line (tax adviser's guidance, Dec 2026). The invoice always adds up to the
 * amount paid:
 * - Each line gets its own place of supply and status from what it is and where the customer is (see PLACE_RULE_OF).
 * - If the quotation carried TAX lines, that tax is what was charged: it is shared across the taxed lines in proportion
 *   (CGST + SGST or IGST by each line's status). Discounts and credit are shown without GST: the tax was charged on the
 *   amounts before them (whether they should lower the taxable value is open with the tax adviser).
 * - Otherwise the amounts were not quoted with tax (Shop prices include GST), so the GST is taken out of each taxed line.
 */
export function computeInvoiceTax(input: TaxInputLine[], g: GstSettings, ctx: TaxContext): TaxResult {
  const body = input.filter((l) => l.code !== 'TAX' && l.amount !== 0);
  const quotedTax = input.filter((l) => l.code === 'TAX').reduce((s, l) => s + l.amount, 0);
  const kinds = body.map((l) => chargeKindOf(l, ctx.goods));
  const statuses = kinds.map((k) => lineTaxStatus(k, ctx, g));
  const rateOf = (l: TaxInputLine) => g.rateByCode[l.code] ?? g.defaultRatePct;

  let basis: TaxBasis;
  let taxes: number[];
  let rates: number[];
  let taxables: number[];

  if (quotedTax > 0) {
    basis = 'QUOTATION_TAX_LINES';
    taxables = body.map((l) => l.amount);
    let inShare = body.map((l, i) => l.amount > 0 && isTaxed(statuses[i]!));
    if (!inShare.some(Boolean)) {
      // An old quotation charged tax on lines that are now exports or switched off: the customer paid it, so it is
      // shown as IGST (or CGST + SGST in Kerala) on the fee lines (else every line) so the invoice adds up.
      const fallback = body.map((l, i) => l.amount > 0 && statuses[i] !== 'PURE_AGENT' && statuses[i] !== 'NOT_TAXED');
      inShare = fallback.some(Boolean) ? fallback : body.map((l) => l.amount > 0);
      inShare.forEach((on, i) => {
        if (on) statuses[i] = !isAbroad(ctx.customer) && sameState(ctx.customer, g.stateCode) ? 'INTRA_STATE' : 'INTER_STATE';
      });
    }
    const shareBase = body.reduce((s, l, i) => s + (inShare[i] ? l.amount : 0), 0);
    const shares = body.map((l, i) => (inShare[i] && shareBase > 0 ? Math.round((quotedTax * l.amount) / shareBase) : 0));
    // Rounding can leave the shares a paisa or two off: put the difference on the largest line that carries tax.
    const diff = quotedTax - shares.reduce((s, x) => s + x, 0);
    if (diff) {
      const largest = body.reduce((best, l, i) => (inShare[i] && (best < 0 || l.amount > body[best]!.amount) ? i : best), -1);
      if (largest >= 0) shares[largest]! += diff;
    }
    taxes = shares;
    rates = body.map((l, i) => (l.amount > 0 && taxes[i] ? Math.round((taxes[i]! / l.amount) * 10_000) / 100 : 0));
  } else {
    rates = body.map((l, i) => (isTaxed(statuses[i]!) && l.amount > 0 ? rateOf(l) : 0));
    taxes = body.map((l, i) => Math.round((l.amount * rates[i]!) / (100 + rates[i]!)));
    taxables = body.map((l, i) => l.amount - taxes[i]!);
    basis = taxes.some(Boolean) || !statuses.includes('EXPORT') ? 'INCLUSIVE_RATES' : 'ZERO_RATED_EXPORT';
  }

  const lines: InvoiceLine[] = body.map((l, i) => {
    const status = statuses[i]!;
    const kind = kinds[i]!;
    return {
      description: kind === 'PURE_AGENT' && l.code === 'PRODUCT' ? pureAgentDescription(l.description) : l.description,
      sac: sacForKind(g, kind, l.code),
      taxableValue: taxables[i]!,
      ratePct: rates[i]!,
      ...split(taxes[i]!, status),
      total: taxables[i]! + taxes[i]!,
      taxStatus: status,
      placeOfSupply: placeOfSupplyLabel(status, kind, ctx, g.stateCode),
    };
  });
  const sum = (f: (l: InvoiceLine) => number) => lines.reduce((s, l) => s + f(l), 0);

  // The invoice's supply: the kinds of taxed or exported line it has (lines outside GST do not count).
  const kindsOfSupply = [...new Set(lines.map((l) => l.taxStatus!).filter((s) => s === 'INTRA_STATE' || s === 'INTER_STATE' || s === 'EXPORT'))] as SupplyType[];
  const places = [...new Set(lines.map((l) => l.placeOfSupply).filter(Boolean))];
  const supply: SupplyType = kindsOfSupply.length === 1 ? kindsOfSupply[0]! : kindsOfSupply.length ? 'MIXED' : (byLocation(ctx.customer, g) as SupplyType);
  const placeOfSupply = places.length === 1 ? places[0]! : places.length ? 'See each line' : placeOfSupplyLabel(byLocation(ctx.customer, g), 'FORWARDING', ctx, g.stateCode) || 'India';
  return {
    lines,
    basis,
    supply,
    placeOfSupply,
    series: lines.some((l) => l.taxStatus === 'EXPORT') ? 'E' : 'D',
    totals: { taxable: sum((l) => l.taxableValue), cgst: sum((l) => l.cgst), sgst: sum((l) => l.sgst), igst: sum((l) => l.igst), total: sum((l) => l.total) },
  };
}

/**
 * The GST a quotation should charge: the configured rate on each line that is taxed for this customer (exports,
 * pure agent reimbursements and switched-off kinds of charge carry none). Without a customer, every line GST is
 * switched on for counts (the old behaviour).
 */
export function quotationTaxableInr(lines: { code: QuotationLineCode; label: string; amount: number }[], g: GstSettings | undefined, ctx?: TaxContext): number {
  return lines
    .filter((l) => l.code !== 'TAX' && l.code !== 'DISCOUNT')
    .filter((l) => {
      if (!g) return true;
      // Without a customer a product line is taken as Personal Shopper (pure agent): never taxed.
      if (!ctx) return gstApplies(g, l.code) && l.code !== 'PRODUCT' && l.code !== 'PRICE_ADJUSTMENT';
      return isTaxed(lineTaxStatus(chargeKindOf({ code: l.code, description: l.label }, ctx.goods), ctx, g));
    })
    .reduce((s, l) => s + l.amount, 0);
}

/** The customer's GST location: an Indian customer's state comes from their address on record. */
export function customerLocation(country: string, region?: string, gstin?: string): CustomerLocation {
  const c = country.toUpperCase();
  const stateCode = c === 'IN' ? stateCodeFromName(region) : undefined;
  return { country: c, ...(stateCode ? { stateCode } : {}), ...(gstin ? { gstin } : {}) };
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function below1000(n: number): string {
  const parts: string[] = [];
  if (n >= 100) parts.push(`${ONES[Math.floor(n / 100)]} Hundred`);
  const r = n % 100;
  if (r) parts.push(r < 20 ? ONES[r]! : `${TENS[Math.floor(r / 10)]}${r % 10 ? ` ${ONES[r % 10]}` : ''}`);
  return parts.join(' and ');
}

/** "Indian Rupees One Thousand Two Hundred and Fifty Only" (lakhs and crores) for an amount in paise. */
export function rupeesInWords(paise: number): string {
  const negative = paise < 0;
  const abs = Math.abs(Math.round(paise));
  let rupees = Math.floor(abs / 100);
  const ps = abs % 100;
  const groups: [number, string][] = [[10_000_000, 'Crore'], [100_000, 'Lakh'], [1000, 'Thousand']];
  const words: string[] = [];
  for (const [size, name] of groups) {
    if (rupees >= size) {
      words.push(`${below1000(Math.floor(rupees / size)) || ''} ${name}`.trim());
      rupees %= size;
    }
  }
  if (rupees) words.push(below1000(rupees));
  const rupeeText = words.length ? words.join(' ') : 'Zero';
  const paiseText = ps ? ` and ${below1000(ps)} Paise` : '';
  return `${negative ? 'Minus ' : ''}Indian Rupees ${rupeeText}${paiseText} Only`;
}
