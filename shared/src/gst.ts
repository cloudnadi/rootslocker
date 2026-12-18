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
  /**
   * Place-of-supply rule per kind of charge, for customers abroad and in India, over DEFAULT_PLACE_RULES. The pending
   * treatments (other-state hub services, forwarding, shipping handling) are changed here, without a code edit.
   */
  placeRules?: { abroad?: Partial<Record<ChargeKind, PlaceRule>>; india?: Partial<Record<ChargeKind, PlaceRule>> };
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
  LOCAL_PICKUP: 'serviceCharges',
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
 * before Dec 2026); credit notes "RL/26-27/CN/0001" to "RL/26-27/CN/9999", then "RL/26-27/CN/A000" to "A999", "B000"
 * and so on to "Z999". At most 16 characters, letters, digits, "/" and "-" only (Rule 46): a number that would be longer
 * is refused rather than printed.
 */
export function formatInvoiceNumber(prefix: string, fy: string, sequence: number, series?: InvoiceSeries | 'CN'): string {
  const [a, b] = fy.split('-');
  const head = `${prefix}/${a!.slice(2)}-${b}/${series ? `${series}/` : ''}`;
  const width = series ? Math.max(1, 16 - head.length) : 6;
  let number = `${head}${String(sequence).padStart(width, '0')}`;
  // Credit notes after 9999: a letter and three digits, 1000 numbers per letter (10000 = A000, 11000 = B000).
  if (series === 'CN' && width > 1 && sequence >= 10 ** width) {
    const perLetter = 10 ** (width - 1);
    const n = sequence - 10 ** width;
    const letter = Math.floor(n / perLetter);
    if (letter > 25) throw new Error('Credit note numbers for this financial year are used up');
    number = `${head}${String.fromCharCode(65 + letter)}${String(n % perLetter).padStart(width - 1, '0')}`;
  }
  if (number.length > 16) throw new Error(`Invoice number ${number} would be longer than 16 characters: this series is used up for ${fy}`);
  return number;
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
  'LOCAL_PICKUP',
  'CARRIER',
  'DOMESTIC_COURIER',
  'CONCIERGE',
  'CONCIERGE_ON_GOODS',
  'CANCELLATION',
  'PURE_AGENT',
  'GOODS',
  'OTHER',
  'DISCOUNT',
] as const;
export type ChargeKind = (typeof CHARGE_KINDS)[number];

/**
 * Kinds that existed once and were merged into another. Saved GST settings (`sacByKind`, `placeRules`) may still
 * name them: they are dropped when read or saved. DELAYED_COLLECTION was the same charge as STORAGE (storage after
 * the free period, same SAC and place of supply).
 */
export const RETIRED_CHARGE_KINDS: Readonly<Record<string, ChargeKind>> = { DELAYED_COLLECTION: 'STORAGE' };

/** A per-kind settings record without retired kinds (see RETIRED_CHARGE_KINDS). */
export function withoutRetiredKinds<T>(rec: Partial<Record<string, T>> | undefined): Partial<Record<ChargeKind, T>> | undefined {
  if (!rec) return rec;
  return Object.fromEntries(Object.entries(rec).filter(([k]) => !(k in RETIRED_CHARGE_KINDS))) as Partial<Record<ChargeKind, T>>;
}

export const CHARGE_KIND_LABELS: Record<ChargeKind, string> = {
  PERSONAL_SHOPPING_FEE: 'Personal Shopper fee',
  FORWARDING: 'Forwarding & consolidation',
  SHIPPING_HANDLING: 'Shipping handling fee',
  RECEIVING: 'Receiving fee',
  REPACKING: 'Repacking / seller-box removal',
  FRAGILE_PROTECTION: 'Fragile item protection',
  GIFT_PREPARATION: 'Gift preparation',
  STORAGE: 'Storage (incl. delayed collection after the free period)',
  LOCAL_PICKUP: 'Local pickup (our staff collect goods in India)',
  CARRIER: 'International carrier charge',
  DOMESTIC_COURIER: 'Domestic courier (India)',
  CONCIERGE: 'Concierge errand / advice',
  CONCIERGE_ON_GOODS: 'Concierge task performed on goods',
  CANCELLATION: 'Cancellation fee (follows the cancelled service)',
  PURE_AGENT: 'Product cost (Personal Shopper, pure agent)',
  GOODS: 'Goods we sell (Shop, hampers)',
  OTHER: 'Other charges',
  DISCOUNT: 'Discounts and credit',
};

/**
 * Where each kind of charge is supplied (IGST Act s.13 for services to customers abroad, s.12 inside India):
 * - SUPPLIER: performed at our hub in Kerala: CGST + SGST.
 * - CUSTOMER: the customer's location: export abroad, CGST + SGST in Kerala, IGST in another state.
 * - CARRIER: transport of goods; abroad an export, an unregistered Indian customer CGST + SGST (goods handed over
 *   in Kerala, s.12(8)), a registered one in another state IGST.
 * - GOODS: a sale of goods, by delivery address: export of goods, CGST + SGST in Kerala, IGST elsewhere.
 * - PURE_AGENT: outside GST.  NONE: no GST (discounts).
 */
export const PLACE_RULES = ['SUPPLIER', 'CUSTOMER', 'CARRIER', 'GOODS', 'PURE_AGENT', 'NONE'] as const;
export type PlaceRule = (typeof PLACE_RULES)[number];

/** Place-of-supply rules per kind of charge, by where the customer is. */
export interface PlaceRules {
  abroad: Record<ChargeKind, PlaceRule>;
  india: Record<ChargeKind, PlaceRule>;
}

/**
 * The company's proposed treatment (Dec 2026). Several entries await the CA's written confirmation (other-state hub
 * services, FORWARDING and SHIPPING_HANDLING): change them in Admin → GST (`placeRules`) without a code change.
 * CANCELLATION follows the service it cancels when the line says which (`underlying`), else these entries.
 */
export const DEFAULT_PLACE_RULES: PlaceRules = {
  // Customer abroad: services on goods at the hub are taxed in Kerala; the rest is a zero-rated export.
  abroad: {
    PERSONAL_SHOPPING_FEE: 'CUSTOMER',
    FORWARDING: 'CUSTOMER',
    SHIPPING_HANDLING: 'CUSTOMER',
    RECEIVING: 'SUPPLIER',
    REPACKING: 'SUPPLIER',
    FRAGILE_PROTECTION: 'SUPPLIER',
    GIFT_PREPARATION: 'SUPPLIER',
    STORAGE: 'SUPPLIER',
    // Goods collected and carried within India, to our hub in Kerala (pending CA).
    LOCAL_PICKUP: 'SUPPLIER',
    CARRIER: 'CARRIER',
    DOMESTIC_COURIER: 'CARRIER',
    CONCIERGE: 'CUSTOMER',
    CONCIERGE_ON_GOODS: 'SUPPLIER',
    CANCELLATION: 'CUSTOMER',
    PURE_AGENT: 'PURE_AGENT',
    GOODS: 'GOODS',
    OTHER: 'SUPPLIER',
    DISCOUNT: 'NONE',
  },
  // Customer in India: fee lines follow the customer's state (pending CA); carrier and courier by registration.
  india: {
    PERSONAL_SHOPPING_FEE: 'CUSTOMER',
    FORWARDING: 'CUSTOMER',
    SHIPPING_HANDLING: 'CUSTOMER',
    RECEIVING: 'CUSTOMER',
    REPACKING: 'CUSTOMER',
    FRAGILE_PROTECTION: 'CUSTOMER',
    GIFT_PREPARATION: 'CUSTOMER',
    STORAGE: 'CUSTOMER',
    LOCAL_PICKUP: 'CUSTOMER',
    CARRIER: 'CARRIER',
    DOMESTIC_COURIER: 'CARRIER',
    CONCIERGE: 'CUSTOMER',
    CONCIERGE_ON_GOODS: 'CUSTOMER',
    CANCELLATION: 'CUSTOMER',
    PURE_AGENT: 'PURE_AGENT',
    GOODS: 'GOODS',
    OTHER: 'CUSTOMER',
    DISCOUNT: 'NONE',
  },
};

/** The rules for customers abroad (shown in Admin → GST). Kept for older callers; see DEFAULT_PLACE_RULES. */
export const PLACE_RULE_OF: Record<ChargeKind, PlaceRule> = DEFAULT_PLACE_RULES.abroad;

/** SAC / HSN codes (company proposal, pending CA). Goods take the product's HSN; CANCELLATION takes the cancelled service's code. */
export const DEFAULT_SAC_BY_KIND: Record<ChargeKind, string> = {
  PERSONAL_SHOPPING_FEE: '998599',
  FORWARDING: '996713',
  SHIPPING_HANDLING: '996799',
  RECEIVING: '996719',
  REPACKING: '998541',
  FRAGILE_PROTECTION: '998541',
  GIFT_PREPARATION: '998541',
  STORAGE: '996729',
  // Road transport of goods (pending CA: a pickup by our own staff is not a courier service like DOMESTIC_COURIER).
  LOCAL_PICKUP: '996511',
  CARRIER: '996812',
  DOMESTIC_COURIER: '996812',
  CONCIERGE: '998599',
  CONCIERGE_ON_GOODS: '998599',
  CANCELLATION: '',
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
  /** Goods: the product's HSN code. */
  hsn?: string;
  /** CANCELLATION: the kind of service cancelled (its place of supply and SAC apply). */
  underlying?: ChargeKind;
  /** DISCOUNT: the line types it applies to (an offer's eligible charges). Absent: our fee lines (else any charge), never pure agent amounts. */
  appliesTo?: readonly QuotationLineCode[];
  /** DISCOUNT: false keeps it as its own line, not deducted from the charges (RootsLocker Credit). */
  apportion?: boolean;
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
  /** INR paise before tax, after any discount deducted from this line. */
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
  /** What the charge is (absent on older invoices). */
  kind?: ChargeKind;
  /** Discount deducted from this line (its share of an offer or discount), INR paise. */
  discount?: number;
  /** Which discount(s) the deduction comes from, e.g. "Offer WELCOMEHOME". */
  discountLabel?: string;
}

export interface InvoiceTotals {
  /** Taxable value: GST and export lines only (pure agent reimbursements and credit excluded). */
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
  /** What the invoice comes to, reimbursements and credit included. */
  total: number;
  /** Pure agent reimbursements, outside GST (absent on older invoices). */
  reimbursements?: number;
}

/** How the tax was worked out, printed on the invoice's audit trail. */
export type TaxBasis = 'QUOTATION_TAX_LINES' | 'INCLUSIVE_RATES' | 'ZERO_RATED_EXPORT';

export interface TaxResult {
  lines: InvoiceLine[];
  totals: InvoiceTotals;
  basis: TaxBasis;
  /** The invoice as a whole: one supply type, or MIXED. */
  supply: SupplyType;
  /** The invoice's place of supply, or "See each line" when the lines differ. */
  placeOfSupply: string;
  /** Invoice series: E when any line is a zero-rated export under LUT, else D (domestic). */
  series: InvoiceSeries;
}

export type InvoiceSeries = 'D' | 'E';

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
    case 'LOCAL_PICKUP':
      return 'LOCAL_PICKUP';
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
      if (/cancel/.test(d)) return 'CANCELLATION';
      if (/delayed collection|late collection/.test(d)) return 'STORAGE';
      if (/\b(local )?pick-?up\b/.test(d)) return 'LOCAL_PICKUP';
      if (/concierge|errand|advice|consult/.test(d)) return /\b(pack|repack|wrap|inspect|photo|on goods|label)/.test(d) ? 'CONCIERGE_ON_GOODS' : 'CONCIERGE';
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
  LOCAL_PICKUP: 'serviceCharges',
  CONCIERGE: 'serviceCharges',
  CONCIERGE_ON_GOODS: 'serviceCharges',
  CANCELLATION: 'serviceCharges',
  OTHER: 'serviceCharges',
  CARRIER: 'carrierCharges',
  DOMESTIC_COURIER: 'domesticShipping',
  GOODS: 'productPrice',
  PURE_AGENT: undefined,
  DISCOUNT: undefined,
};

const isAbroad = (c: CustomerLocation) => c.country.toUpperCase() !== 'IN';
const sameState = (c: CustomerLocation, supplierStateCode: string) => !!c.stateCode && c.stateCode === supplierStateCode;

type RuleSettings = Pick<GstSettings, 'stateCode' | 'exportZeroRated' | 'applyTo' | 'placeRules'>;

/** The place-of-supply rule for a kind of charge and this customer (configured rules first, then the defaults). */
export function placeRuleFor(kind: ChargeKind, ctx: TaxContext, g: Pick<GstSettings, 'placeRules'>): PlaceRule {
  // Delivery of goods we sell (a hamper) is part of the sale: it follows the delivery address, not the customer.
  if (ctx.goods && kind === 'DOMESTIC_COURIER') return 'GOODS';
  const where = isAbroad(ctx.customer) ? 'abroad' : 'india';
  return g.placeRules?.[where]?.[kind] ?? DEFAULT_PLACE_RULES[where][kind];
}

/** India or abroad, by state: the status of a supply whose place of supply is `where`. Unknown Indian state = IGST (safe default). */
function byLocation(where: CustomerLocation, g: Pick<GstSettings, 'stateCode' | 'exportZeroRated'>): LineTaxStatus {
  if (isAbroad(where)) return g.exportZeroRated ? 'EXPORT' : 'INTER_STATE';
  return sameState(where, g.stateCode) ? 'INTRA_STATE' : 'INTER_STATE';
}

/** Registered in another state: the carrier's place of supply is the customer's state. */
const registeredElsewhere = (c: CustomerLocation, supplierStateCode: string) => !!c.gstin && c.gstin.slice(0, 2) !== supplierStateCode;

/** How one kind of charge is taxed for this customer. */
export function lineTaxStatus(kind: ChargeKind, ctx: TaxContext, g: RuleSettings): LineTaxStatus {
  const rule = placeRuleFor(kind, ctx, g);
  if (rule === 'PURE_AGENT') return 'PURE_AGENT';
  if (rule === 'NONE') return 'NOT_TAXED';
  let status: LineTaxStatus;
  if (rule === 'SUPPLIER') status = 'INTRA_STATE';
  else if (rule === 'CUSTOMER') status = byLocation(ctx.customer, g);
  else if (rule === 'GOODS') status = byLocation(ctx.deliveryTo ?? ctx.customer, g);
  else if (isAbroad(ctx.customer)) status = g.exportZeroRated ? 'EXPORT' : 'INTER_STATE';
  // Carrier inside India: handed over to the customer in Kerala unless they are GST-registered elsewhere.
  else status = registeredElsewhere(ctx.customer, g.stateCode) ? 'INTER_STATE' : 'INTRA_STATE';
  // An export stays an export (zero-rated) whatever the switches; a taxable line the admin switched off has no GST.
  const sw = SWITCH_OF[kind];
  if (status !== 'EXPORT' && sw && !gstApplyTo(g)[sw]) return 'NOT_TAXED';
  return status;
}

export const isTaxed = (s: LineTaxStatus) => s === 'INTRA_STATE' || s === 'INTER_STATE';

/**
 * The SAC or HSN code printed on a line. Goods take the product's HSN, else the configured goods HSN, and never a
 * service code; pure agent amounts and discounts carry none.
 */
export function sacForKind(g: Pick<GstSettings, 'sacByKind' | 'sacByCode'>, kind: ChargeKind, code: QuotationLineCode, opts: { hsn?: string; underlying?: ChargeKind } = {}): string {
  if (kind === 'DISCOUNT' || kind === 'PURE_AGENT') return '';
  if (kind === 'GOODS') return opts.hsn || g.sacByKind?.GOODS || '';
  if (kind === 'CANCELLATION') return g.sacByKind?.CANCELLATION || sacForKind(g, opts.underlying && opts.underlying !== 'CANCELLATION' ? opts.underlying : 'OTHER', code);
  return g.sacByKind?.[kind] || DEFAULT_SAC_BY_KIND[kind] || g.sacByCode[code] || g.sacByCode.DEFAULT || '';
}

/** "32-Kerala", "27-Maharashtra" or "96-Other Countries (Japan)" for a line, "" for lines outside GST. */
export function placeOfSupplyLabel(status: LineTaxStatus, rule: PlaceRule, ctx: TaxContext, supplierStateCode: string): string {
  if (status === 'PURE_AGENT' || status === 'NOT_TAXED') return '';
  if (status === 'INTRA_STATE') return `${supplierStateCode}-${stateNameFromCode(supplierStateCode) ?? ''}`;
  const where = rule === 'GOODS' ? (ctx.deliveryTo ?? ctx.customer) : ctx.customer;
  if (isAbroad(where)) return `96-Other Countries (${countryLabel(where.country)})`;
  if (rule === 'CARRIER' && ctx.customer.gstin) return `${ctx.customer.gstin.slice(0, 2)}-${stateNameFromCode(ctx.customer.gstin.slice(0, 2)) ?? ''}`;
  return where.stateCode ? `${where.stateCode}-${stateNameFromCode(where.stateCode) ?? ''}` : 'India (state not known)';
}

export interface TaxPart { cgst: number; sgst: number; igst: number }
const NO_TAX: TaxPart = { cgst: 0, sgst: 0, igst: 0 };

/** GST on a value before tax: CGST and SGST each at half the rate, rounded on their own, so they are always equal. */
function taxOn(value: number, ratePct: number, status: LineTaxStatus): TaxPart {
  if (value <= 0 || !ratePct) return NO_TAX;
  if (status === 'INTRA_STATE') {
    const half = Math.round((value * ratePct) / 200);
    return { cgst: half, sgst: half, igst: 0 };
  }
  if (status === 'INTER_STATE') return { cgst: 0, sgst: 0, igst: Math.round((value * ratePct) / 100) };
  return NO_TAX;
}

/** GST inside a price that includes it (Shop and hamper prices): CGST and SGST stay equal and the taxable value takes the rest. */
function taxInside(price: number, ratePct: number, status: LineTaxStatus): TaxPart & { taxable: number } {
  if (price <= 0 || !ratePct || !isTaxed(status)) return { ...NO_TAX, taxable: price };
  if (status === 'INTRA_STATE') {
    const half = Math.round((price * ratePct) / (2 * (100 + ratePct)));
    return { cgst: half, sgst: half, igst: 0, taxable: price - 2 * half };
  }
  const igst = Math.round((price * ratePct) / (100 + ratePct));
  return { cgst: 0, sgst: 0, igst, taxable: price - igst };
}

const partTotal = (t: TaxPart) => t.cgst + t.sgst + t.igst;

/** Splits `total` over the eligible values in proportion, in whole paise that add up exactly (largest remainder). */
export function apportion(values: number[], eligible: boolean[], total: number): number[] {
  const base = values.reduce((s, v, i) => s + (eligible[i] && v > 0 ? v : 0), 0);
  if (base <= 0 || total <= 0) return values.map(() => 0);
  const raw = values.map((v, i) => (eligible[i] && v > 0 ? (total * v) / base : 0));
  const out = raw.map(Math.floor);
  let left = total - out.reduce((s, x) => s + x, 0);
  const order = raw.map((r, i) => ({ i, frac: r - Math.floor(r), v: values[i]! })).filter((x) => eligible[x.i] && x.v > 0).sort((a, b) => b.frac - a.frac || b.v - a.v || a.i - b.i);
  for (let k = 0; left > 0 && order.length; k = (k + 1) % order.length, left--) out[order[k]!.i]! += 1;
  return out;
}

interface PreparedLine {
  line: TaxInputLine;
  kind: ChargeKind;
  rule: PlaceRule;
  status: LineTaxStatus;
  /** Amount after any discount deducted from it. */
  net: number;
  discount: number;
  discountLabels: string[];
}

/** Each charge with its kind and status, and discounts deducted from the charges they apply to (never pure agent amounts). */
function prepare(input: TaxInputLine[], g: GstSettings, ctx: TaxContext): { items: PreparedLine[]; standalone: TaxInputLine[] } {
  const items: PreparedLine[] = input
    .filter((l) => l.code !== 'TAX' && l.code !== 'DISCOUNT' && l.amount !== 0)
    .map((line) => {
      const kind = chargeKindOf(line, ctx.goods);
      const effective = kind === 'CANCELLATION' && line.underlying && line.underlying !== 'CANCELLATION' ? line.underlying : kind;
      const rule = placeRuleFor(effective, ctx, g);
      return { line, kind, rule, status: lineTaxStatus(effective, ctx, g), net: line.amount, discount: 0, discountLabels: [] };
    });
  const standalone: TaxInputLine[] = [];
  for (const d of input.filter((l) => l.code === 'DISCOUNT' && l.amount !== 0)) {
    const amount = -d.amount;
    if (d.apportion === false || amount <= 0) { standalone.push(d); continue; }
    // An offer's own charges when it says which; otherwise our fee lines (else any charge), never pure agent amounts.
    const open = items.map((it) => it.net > 0 && it.kind !== 'PURE_AGENT');
    const fees = open.map((on, i) => on && SWITCH_OF[items[i]!.kind] === 'serviceCharges');
    const eligible = d.appliesTo?.length ? open.map((on, i) => on && d.appliesTo!.includes(items[i]!.line.code)) : fees.some(Boolean) ? fees : open;
    const base = items.reduce((s, it, i) => s + (eligible[i] ? it.net : 0), 0);
    if (base <= 0) { standalone.push(d); continue; }
    const take = Math.min(amount, base);
    apportion(items.map((it) => it.net), eligible, take).forEach((share, i) => {
      if (!share) return;
      const it = items[i]!;
      it.net -= share;
      it.discount += share;
      if (!it.discountLabels.includes(d.description)) it.discountLabels.push(d.description);
    });
    if (take < amount) standalone.push({ ...d, amount: -(amount - take) });
  }
  return { items, standalone };
}

const rateFor = (g: Pick<GstSettings, 'rateByCode' | 'defaultRatePct'>, l: TaxInputLine) => g.rateByCode[l.code] ?? g.defaultRatePct;

/**
 * The GST a quotation charges, computed exactly as the invoice will: per line, on the value after discounts, CGST and
 * SGST each rounded at half the rate. `ratePct` replaces the configured rates (a quotation tax line with its own rate).
 */
export function exactGstInr(input: TaxInputLine[], g: GstSettings, ctx: TaxContext, ratePct?: number): number {
  return partTotal(exactGstParts(input, g, ctx, ratePct));
}

/** `exactGstInr` split into CGST, SGST and IGST, so a quotation can say which GST it charges. */
export function exactGstParts(input: TaxInputLine[], g: GstSettings, ctx: TaxContext, ratePct?: number): TaxPart {
  const { items } = prepare(input, g, ctx);
  return items.reduce<TaxPart>((sum, it) => {
    if (!isTaxed(it.status)) return sum;
    const t = taxOn(it.net, ratePct ?? rateFor(g, it.line), it.status);
    return { cgst: sum.cgst + t.cgst, sgst: sum.sgst + t.sgst, igst: sum.igst + t.igst };
  }, { ...NO_TAX });
}

/** The label of the GST line a quotation adds by itself: which taxes it holds. */
export function gstLineLabel(t: TaxPart): string {
  const parts = [...(t.cgst || t.sgst ? ['CGST + SGST'] : []), ...(t.igst ? ['IGST'] : [])];
  return parts.length ? `GST (${parts.join(' + ')})` : 'GST';
}

/**
 * The GST a discount takes off a quotation that charged GST: the quoted tax minus the tax on the discounted values.
 * Zero when the quotation did not charge GST line by line as `exactGstInr` does (prices including GST, older quotations).
 */
export function discountTaxReliefInr(input: TaxInputLine[], discount: TaxInputLine, g: GstSettings, ctx: TaxContext): number {
  const quoted = input.filter((l) => l.code === 'TAX').reduce((s, l) => s + l.amount, 0);
  if (quoted <= 0 || exactGstInr(input, g, ctx) !== quoted) return 0;
  return Math.max(0, quoted - exactGstInr([...input, discount], g, ctx));
}

/**
 * The tax for what a customer paid, line by line (company rules, Dec 2026). The invoice always adds up to the amount paid:
 * - Each line gets its own place of supply and status from what it is and where the customer is (see DEFAULT_PLACE_RULES).
 * - Discounts are deducted from the lines they apply to, in proportion, so the taxable value is net of them; pure agent
 *   amounts never take a share. RootsLocker Credit (`apportion: false`) stays as its own line.
 * - If the quotation carried TAX lines matching the exact per-line GST, that is the tax. If they do not match (older
 *   quotations, fixed amounts), the quoted tax is shared over the taxed lines in proportion so the invoice still adds up.
 * - Without TAX lines the amounts include GST (Shop prices), so the GST is taken out of each taxed line.
 */
export function computeInvoiceTax(input: TaxInputLine[], g: GstSettings, ctx: TaxContext): TaxResult {
  const { items, standalone } = prepare(input, g, ctx);
  const quotedTax = input.filter((l) => l.code === 'TAX').reduce((s, l) => s + l.amount, 0);
  const statuses = items.map((it) => it.status);

  let basis: TaxBasis;
  let parts: TaxPart[];
  let rates: number[];
  let taxables: number[];

  const exact = items.map((it) => (isTaxed(it.status) ? taxOn(it.net, rateFor(g, it.line), it.status) : NO_TAX));
  if (quotedTax > 0 && exact.reduce((s, t) => s + partTotal(t), 0) === quotedTax) {
    basis = 'QUOTATION_TAX_LINES';
    parts = exact;
    taxables = items.map((it) => it.net);
    rates = items.map((it, i) => (partTotal(exact[i]!) ? rateFor(g, it.line) : 0));
  } else if (quotedTax > 0) {
    basis = 'QUOTATION_TAX_LINES';
    taxables = items.map((it) => it.net);
    let inShare = items.map((it) => it.net > 0 && isTaxed(it.status));
    if (!inShare.some(Boolean)) {
      // An old quotation charged tax on lines that are now exports or switched off: the customer paid it, so it is
      // shown as IGST (or CGST + SGST in Kerala) on the fee lines (else every line) so the invoice adds up.
      const fallback = items.map((it) => it.net > 0 && it.status !== 'PURE_AGENT' && it.status !== 'NOT_TAXED');
      inShare = fallback.some(Boolean) ? fallback : items.map((it) => it.net > 0);
      inShare.forEach((on, i) => {
        if (on) statuses[i] = !isAbroad(ctx.customer) && sameState(ctx.customer, g.stateCode) ? 'INTRA_STATE' : 'INTER_STATE';
      });
    }
    const shares = apportion(items.map((it) => it.net), inShare, quotedTax);
    parts = shares.map((tax, i) => {
      if (statuses[i] !== 'INTRA_STATE') return { cgst: 0, sgst: 0, igst: tax };
      const cgst = Math.floor(tax / 2);
      return { cgst, sgst: tax - cgst, igst: 0 };
    });
    rates = items.map((it, i) => (it.net > 0 && shares[i] ? Math.round((shares[i]! / it.net) * 10_000) / 100 : 0));
  } else {
    const inside = items.map((it) => taxInside(it.net, isTaxed(it.status) ? rateFor(g, it.line) : 0, it.status));
    parts = inside;
    taxables = inside.map((t) => t.taxable);
    rates = items.map((it, i) => (partTotal(inside[i]!) ? rateFor(g, it.line) : 0));
    basis = parts.some((t) => partTotal(t)) || !statuses.includes('EXPORT') ? 'INCLUSIVE_RATES' : 'ZERO_RATED_EXPORT';
  }

  const lines: InvoiceLine[] = items.map((it, i) => {
    const status = statuses[i]!;
    const tax = parts[i]!;
    return {
      description: it.kind === 'PURE_AGENT' && it.line.code === 'PRODUCT' ? pureAgentDescription(it.line.description) : it.line.description,
      sac: sacForKind(g, it.kind, it.line.code, { hsn: it.line.hsn, underlying: it.line.underlying }),
      taxableValue: taxables[i]!,
      ratePct: rates[i]!,
      ...tax,
      total: taxables[i]! + partTotal(tax),
      taxStatus: status,
      placeOfSupply: placeOfSupplyLabel(status, it.rule, ctx, g.stateCode),
      kind: it.kind,
      ...(it.discount ? { discount: it.discount, discountLabel: it.discountLabels.join(', ') } : {}),
    };
  });
  for (const d of standalone) {
    lines.push({ description: d.description, sac: '', taxableValue: d.amount, ratePct: 0, ...NO_TAX, total: d.amount, taxStatus: 'NOT_TAXED', placeOfSupply: '', kind: 'DISCOUNT' });
  }
  return { ...summarizeInvoice(lines, ctx, g), basis };
}

/** Lines that count towards the taxable value: GST and export lines (not pure agent amounts, credit or leftover discounts). */
const inTaxableValue = (l: InvoiceLine) => l.taxStatus !== 'PURE_AGENT' && l.kind !== 'DISCOUNT' && !(l.taxStatus === 'NOT_TAXED' && l.taxableValue < 0);

/** Totals, supply type, place of supply and series of a set of invoice lines. */
export function summarizeInvoice(lines: InvoiceLine[], ctx: TaxContext, g: Pick<GstSettings, 'stateCode' | 'exportZeroRated'>): Omit<TaxResult, 'basis'> {
  const sum = (f: (l: InvoiceLine) => number, only: (l: InvoiceLine) => boolean = () => true) => lines.reduce((s, l) => s + (only(l) ? f(l) : 0), 0);
  const kindsOfSupply = [...new Set(lines.map((l) => l.taxStatus!).filter((s) => s === 'INTRA_STATE' || s === 'INTER_STATE' || s === 'EXPORT'))] as SupplyType[];
  const places = [...new Set(lines.map((l) => l.placeOfSupply).filter(Boolean))];
  const fallback = byLocation(ctx.customer, g);
  const supply: SupplyType = kindsOfSupply.length === 1 ? kindsOfSupply[0]! : kindsOfSupply.length ? 'MIXED' : (fallback as SupplyType);
  const placeOfSupply = places.length === 1 ? places[0]! : places.length ? 'See each line' : placeOfSupplyLabel(fallback, 'CUSTOMER', ctx, g.stateCode) || 'India';
  const reimbursements = sum((l) => l.total, (l) => l.taxStatus === 'PURE_AGENT');
  return {
    lines,
    supply,
    placeOfSupply,
    series: lines.some((l) => l.taxStatus === 'EXPORT') ? 'E' : 'D',
    totals: {
      taxable: sum((l) => l.taxableValue, inTaxableValue),
      cgst: sum((l) => l.cgst),
      sgst: sum((l) => l.sgst),
      igst: sum((l) => l.igst),
      total: sum((l) => l.total),
      ...(reimbursements ? { reimbursements } : {}),
    },
  };
}

/**
 * An order with both domestic-taxable and export lines gets two invoices: the export invoice under LUT (first) and the
 * domestic tax invoice. The pure agent reimbursement goes with the Personal Shopper fee; credit and discounts that could
 * not be deducted from a line go on the first invoice. Otherwise one invoice.
 */
export function splitByInvoiceType(r: TaxResult, ctx: TaxContext, g: Pick<GstSettings, 'stateCode' | 'exportZeroRated'>): TaxResult[] {
  const isExport = (l: InvoiceLine) => l.taxStatus === 'EXPORT';
  const isDomestic = (l: InvoiceLine) => l.taxStatus === 'INTRA_STATE' || l.taxStatus === 'INTER_STATE' || (l.taxStatus === 'NOT_TAXED' && l.kind !== 'DISCOUNT' && l.taxableValue > 0);
  if (!r.lines.some(isExport) || !r.lines.some(isDomestic)) return [r];
  const fee = r.lines.find((l) => l.kind === 'PERSONAL_SHOPPING_FEE');
  const reimbursementsGoDomestic = !!fee && isDomestic(fee);
  const exportLines: InvoiceLine[] = [];
  const domesticLines: InvoiceLine[] = [];
  for (const l of r.lines) {
    if (isDomestic(l)) domesticLines.push(l);
    else if (l.taxStatus === 'PURE_AGENT' && reimbursementsGoDomestic) domesticLines.push(l);
    else exportLines.push(l);
  }
  const zeroRated: TaxBasis = 'ZERO_RATED_EXPORT';
  return [
    { ...summarizeInvoice(exportLines, ctx, g), basis: zeroRated },
    { ...summarizeInvoice(domesticLines, ctx, g), basis: r.basis === zeroRated ? 'INCLUSIVE_RATES' : r.basis },
  ];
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
