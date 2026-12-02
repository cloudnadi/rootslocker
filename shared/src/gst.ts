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
  /** SAC/HSN code printed per line type; `DEFAULT` is used for the rest. */
  sacByCode: Partial<Record<QuotationLineCode | 'DEFAULT', string>>;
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
  /** The price of products bought for the customer (Personal Shopper). */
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

/** Defaults: GST on our fees and on shipping (as charged until Dec 2026), not on the product price (as the website says). */
export const DEFAULT_GST_APPLY_TO: GstApplyTo = { serviceCharges: true, carrierCharges: true, domesticShipping: true, productPrice: false };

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

/** "RL/26-27/000042": at most 16 characters, letters, digits, "/" and "-" only, as GST requires. */
export function formatInvoiceNumber(prefix: string, fy: string, sequence: number): string {
  const [a, b] = fy.split('-');
  return `${prefix}/${a!.slice(2)}-${b}/${String(sequence).padStart(6, '0')}`;
}

export type SupplyType = 'EXPORT' | 'INTRA_STATE' | 'INTER_STATE';

export interface TaxInputLine {
  code: QuotationLineCode;
  description: string;
  /** INR minor units (paise), as quoted and paid. Negative for discounts. */
  amount: number;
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
}

/** Sends `tax` to CGST + SGST (halves, SGST takes the odd paisa) or IGST by supply type; nothing for a zero-rated export. */
function split(tax: number, supply: SupplyType) {
  if (supply === 'INTRA_STATE') {
    const cgst = Math.floor(tax / 2);
    return { cgst, sgst: tax - cgst, igst: 0 };
  }
  return { cgst: 0, sgst: 0, igst: tax };
}

const sacFor = (g: GstSettings, code: QuotationLineCode) => g.sacByCode[code] ?? g.sacByCode.DEFAULT ?? '';

/**
 * The tax for what a customer paid. The invoice always adds up to the amount paid:
 * - If the quotation carried TAX lines, that tax is what was charged on top of the other lines: it is shared
 *   across them in proportion and split into CGST + SGST or IGST.
 * - Otherwise the amounts were not quoted with tax, so each line is treated as tax-inclusive and the GST is
 *   taken out of it at the configured rate (a zero-rated export has none).
 * Lines whose kind of charge GST is switched off for (settings `applyTo`) carry no GST either way.
 */
export function computeInvoiceTax(input: TaxInputLine[], g: GstSettings, supply: SupplyType): TaxResult {
  const body = input.filter((l) => l.code !== 'TAX' && l.amount !== 0);
  const quotedTax = input.filter((l) => l.code === 'TAX').reduce((s, l) => s + l.amount, 0);
  const base = body.reduce((s, l) => s + l.amount, 0);

  let basis: TaxBasis;
  let taxes: number[];
  let rates: number[];
  let taxables: number[];

  if (quotedTax > 0 && base > 0) {
    basis = 'QUOTATION_TAX_LINES';
    taxables = body.map((l) => l.amount);
    // The quoted tax belongs to the lines GST applies to (the admin's switches). If none of them is on the
    // invoice (an old quotation), it is shared across every line so the invoice still adds up to what was paid.
    const taxed = body.map((l) => gstApplies(g, l.code));
    const taxedBase = body.reduce((s, l, i) => s + (taxed[i] ? l.amount : 0), 0);
    const inShare = (i: number) => (taxedBase > 0 ? taxed[i]! : true);
    const shareBase = taxedBase > 0 ? taxedBase : base;
    const shares = body.map((l, i) => (inShare(i) ? Math.round((quotedTax * l.amount) / shareBase) : 0));
    // Rounding can leave the shares a paisa or two off: put the difference on the largest line that carries tax.
    const diff = quotedTax - shares.reduce((s, x) => s + x, 0);
    if (diff) {
      const largest = body.reduce((best, l, i) => (inShare(i) && (best < 0 || l.amount > body[best]!.amount) ? i : best), -1);
      shares[largest]! += diff;
    }
    taxes = shares;
    rates = body.map((l, i) => (l.amount > 0 ? Math.round((taxes[i]! / l.amount) * 10_000) / 100 : 0));
  } else if (supply === 'EXPORT' && g.exportZeroRated) {
    basis = 'ZERO_RATED_EXPORT';
    taxables = body.map((l) => l.amount);
    taxes = body.map(() => 0);
    rates = body.map(() => 0);
  } else {
    basis = 'INCLUSIVE_RATES';
    rates = body.map((l) => gstRateFor(g, l.code)); // 0 for a kind of charge GST is switched off for
    taxes = body.map((l, i) => Math.round((l.amount * rates[i]!) / (100 + rates[i]!)));
    taxables = body.map((l, i) => l.amount - taxes[i]!);
  }

  const lines: InvoiceLine[] = body.map((l, i) => {
    const parts = split(taxes[i]!, supply);
    return { description: l.description, sac: sacFor(g, l.code), taxableValue: taxables[i]!, ratePct: rates[i]!, ...parts, total: taxables[i]! + taxes[i]! };
  });
  const sum = (f: (l: InvoiceLine) => number) => lines.reduce((s, l) => s + f(l), 0);
  return { lines, basis, totals: { taxable: sum((l) => l.taxableValue), cgst: sum((l) => l.cgst), sgst: sum((l) => l.sgst), igst: sum((l) => l.igst), total: sum((l) => l.total) } };
}

/** Where the supply is taxed: outside India is an export; inside, the same state as the supplier is intra-state. */
export function supplyType(customer: { country: string; stateCode?: string }, supplierStateCode: string): { supply: SupplyType; placeOfSupply: string } {
  if (customer.country.toUpperCase() !== 'IN') return { supply: 'EXPORT', placeOfSupply: 'Outside India' };
  const name = stateNameFromCode(customer.stateCode);
  if (customer.stateCode && customer.stateCode === supplierStateCode) return { supply: 'INTRA_STATE', placeOfSupply: `${customer.stateCode}-${name}` };
  // An Indian customer whose state is unknown is taxed as inter-state (IGST), the safe default for a supply from another state.
  return { supply: 'INTER_STATE', placeOfSupply: customer.stateCode ? `${customer.stateCode}-${name}` : 'India (state not known)' };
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
