import { chargeKindOf, exactGstInr, exactGstParts, gstLineLabel, gstReady, quotationTaxableInr, type TaxContext } from './gst';
import { forwardingFeeFor, shippingHandlingFor, type CarrierConfig, type PlatformConfig } from './config';
import { carrierWeightRule, chargeableWeightKg, isCarrierUsable, shippingHandlingFee, wholeRupees, zoneRateInr, type HandlingFeeRule } from './shipping-estimates';
import { convertFromInr, type CurrencyCode } from './currency';
import type { Dimensions, QuotationLine, QuotationLineCode } from './types';

/**
 * Modular quotation engine.
 *
 *   Product value
 * + Personal shopping fee
 * + India domestic shipping
 * + Handling fee
 * + Packaging fee
 * + International shipping
 * + Applicable taxes/charges
 * = Customer payable amount
 *
 * Each step is a `PricingRule` so new rules (discounts, loyalty, insurance…) can be added
 * without touching UI code. All amounts are INR minor units (paise).
 */
export interface PricingInput {
  productValueInr?: number;
  /** Override the configured personal-shopping fee (absolute, INR minor). */
  serviceFeeOverrideInr?: number;
  applyServiceFee?: boolean;
  domesticShippingInr?: number;
  /** Pickups arranged for this order: the configured pickup arrangement fee is charged once per pickup. */
  localPickups?: number;
  /** The courier's actual charge for the pickups (INR paise), entered by staff. Counts as at least one pickup. */
  pickupCarrierInr?: number;
  applyHandlingFee?: boolean;
  applyPackagingFee?: boolean;
  /** The carrier the shipment goes with: its own forwarding & consolidation fee (if set) replaces the platform default. */
  carrierCode?: string;
  /**
   * Personal Shopper price differences carried to this (shipping) quotation: the shop's actual bill minus the quoted
   * product price, one line per request, signed (+ added, − deducted). Set by the server from the shipment's items.
   */
  priceAdjustments?: { label: string; amountInr: number }[];
  /** Label of the product line (Personal Shopper: "Product price (incl. GST, as expected)"). Set by the server. */
  productLabel?: string;
  /** Repacking: remove the seller boxes (the configured repacking fee, once). */
  repack?: boolean;
  /** Repacking: how many items get extra protection (the configured fee per item). */
  fragileProtectionItems?: number;
  /** Repacking: gift preparation (the configured starting price). */
  giftPreparation?: boolean;
  storageFeeInr?: number;
  internationalShippingInr?: number;
  internationalShippingEstimated?: boolean;
  /** Add the RootsLocker shipping handling fee: max(international shipping × pct, minimum). */
  applyShippingHandlingFee?: boolean;
  taxes?: { label: string; ratePct?: number; amountInr?: number }[];
  otherCharges?: { label: string; amountInr: number }[];
  discountInr?: number;
}

export interface PricingContext {
  config: Pick<
    PlatformConfig,
    'personalShoppingFeePct' | 'minimumServiceFeeInr' | 'handlingFeeInr' | 'packagingFeeInr' | 'repackFeeInr'
  > &
    Partial<Pick<PlatformConfig, 'shippingHandlingFeePct' | 'shippingHandlingFeeMinInr' | 'fragileProtectionPerItemInr' | 'giftPackagingFromInr' | 'localPickupFeeInr' | 'carriers' | 'gst'>>;
  /** Who the quotation is for and what it sells: decides which lines GST is charged on (tax adviser, Dec 2026). */
  tax?: TaxContext;
}

export type PricingRule = (input: PricingInput, ctx: PricingContext, linesSoFar: QuotationLine[]) => QuotationLine[];

const line = (code: QuotationLineCode, label: string, amount: number, estimated = false): QuotationLine => ({
  code,
  label,
  amount: Math.round(amount),
  ...(estimated ? { estimated } : {}),
});

const nonNegative = (n: number | undefined) => {
  if (n === undefined) return 0;
  if (!Number.isFinite(n) || n < 0) throw new Error('Pricing amounts must be non-negative numbers');
  return n;
};

export const productValueRule: PricingRule = (input) =>
  input.productValueInr ? [line('PRODUCT', input.productLabel ?? 'Product price', nonNegative(input.productValueInr))] : [];

export const serviceFeeRule: PricingRule = (input, ctx) => {
  if (!input.applyServiceFee) return [];
  if (input.serviceFeeOverrideInr !== undefined) {
    return [line('SERVICE_FEE', 'Personal shopping fee', nonNegative(input.serviceFeeOverrideInr))];
  }
  const pct = (nonNegative(input.productValueInr) * ctx.config.personalShoppingFeePct) / 100;
  return [line('SERVICE_FEE', 'Personal shopping fee', Math.max(pct, ctx.config.minimumServiceFeeInr))];
};

export const domesticShippingRule: PricingRule = (input) =>
  input.domesticShippingInr ? [line('DOMESTIC_SHIPPING', 'India domestic shipping', nonNegative(input.domesticShippingInr))] : [];

/**
 * The pickup charges a set of packages brings to a shipping quotation: one pickup per distinct pickup reference,
 * and that pickup's courier charge counted once (the packages of one pickup share the reference and the charge).
 */
export function pickupChargesOf(items: Array<{ pickupRef?: string; pickupCarrierInr?: number }>): { pickups: number; carrierInr: number } {
  const byRef = new Map<string, number>();
  for (const i of items) {
    const ref = i.pickupRef?.trim();
    if (!ref) continue;
    byRef.set(ref, Math.max(byRef.get(ref) ?? 0, Math.max(0, i.pickupCarrierInr ?? 0)));
  }
  return { pickups: byRef.size, carrierInr: [...byRef.values()].reduce((a, b) => a + b, 0) };
}

export const PICKUP_CARRIER_LABEL = 'Pickup service (carrier charge)';
export const PICKUP_ARRANGEMENT_LABEL = 'Pickup arrangement fee';

/**
 * Pickup in India, two lines: the courier's actual charge as entered by staff (a domestic courier charge), and our
 * arrangement fee per pickup from the configuration. A carrier charge with no pickup count counts as one pickup.
 * Customers see the two as one "Pickup" line (customerFacingLines); the invoice and finance keep them apart.
 */
export const localPickupRule: PricingRule = (input, ctx) => {
  const carrier = nonNegative(input.pickupCarrierInr);
  const n = Math.max(Math.floor(input.localPickups ?? 0), carrier > 0 ? 1 : 0, 0);
  const each = ctx.config.localPickupFeeInr ?? 0;
  const out: QuotationLine[] = [];
  if (carrier > 0) out.push(line('DOMESTIC_SHIPPING', PICKUP_CARRIER_LABEL, carrier));
  if (n > 0 && each > 0) out.push(line('LOCAL_PICKUP', n === 1 ? PICKUP_ARRANGEMENT_LABEL : `${PICKUP_ARRANGEMENT_LABEL} (${n} × ${(each / 100).toLocaleString('en-IN')})`, n * each));
  return out;
};

export const handlingRule: PricingRule = (input, ctx) =>
  input.applyHandlingFee && ctx.config.handlingFeeInr > 0 ? [line('HANDLING', 'Receiving fee', ctx.config.handlingFeeInr)] : [];

export const packagingRule: PricingRule = (input, ctx) => {
  const out: QuotationLine[] = [];
  if (input.applyPackagingFee) out.push(line('PACKAGING', 'Forwarding & consolidation', forwardingFeeFor(ctx.config)));
  if (input.repack) out.push(line('PACKAGING', 'Repacking', ctx.config.repackFeeInr));
  return out;
};

/** Extra protection for fragile items: the configured price for each protected item. */
export const fragileProtectionRule: PricingRule = (input, ctx) => {
  const n = Math.max(0, Math.floor(input.fragileProtectionItems ?? 0));
  const each = ctx.config.fragileProtectionPerItemInr ?? 0;
  return n > 0 && each > 0 ? [line('PACKAGING', `Extra protection for fragile items (${n} × ${(each / 100).toLocaleString('en-IN')})`, n * each)] : [];
};

/** Gift preparation: the configured starting price (the team can adjust it on the quotation with an extra charge or discount). */
export const giftPreparationRule: PricingRule = (input, ctx) =>
  input.giftPreparation && (ctx.config.giftPackagingFromInr ?? 0) > 0 ? [line('PACKAGING', 'Gift preparation', ctx.config.giftPackagingFromInr!)] : [];

export const storageRule: PricingRule = (input) =>
  input.storageFeeInr ? [line('STORAGE', 'Extended storage', nonNegative(input.storageFeeInr))] : [];

export const internationalShippingRule: PricingRule = (input) =>
  input.internationalShippingInr
    ? [
        line(
          'INTERNATIONAL_SHIPPING',
          input.internationalShippingEstimated ? 'International shipping (estimate)' : 'International shipping',
          nonNegative(input.internationalShippingInr),
          !!input.internationalShippingEstimated,
        ),
      ]
    : [];

/** Same formula as the public shipping calculator (shippingHandlingFee). */
export const shippingHandlingRule: PricingRule = (input, ctx) => {
  if (!input.applyShippingHandlingFee || !input.internationalShippingInr) return [];
  // The carrier's own handling % when it has one (e.g. India Post 12.5%), else the platform %; platform minimum.
  const { pct, minInr: min } = shippingHandlingFor(ctx.config, input.carrierCode);
  const fee = Math.max(Math.round((nonNegative(input.internationalShippingInr) * pct) / 100), min);
  return [line('HANDLING', 'Shipping handling fee', fee, !!input.internationalShippingEstimated)];
};

/**
 * The lines a customer sees: the shipping handling fee is folded into the international shipping line, so the
 * customer sees one shipping price (the same single charge the public calculator shows). The stored quotation keeps
 * both lines, because the GST invoice and finance reports need them apart; use this only for display (quotation
 * pages, receipts), never for tax or totals. Lines without an international shipping line are returned unchanged.
 */
export function customerFacingLines(lines: QuotationLine[]): QuotationLine[] {
  return mergePickupLines(mergeShippingHandling(lines));
}

/** The pickup carrier charge and our arrangement fee shown as one "Pickup" line, where the first of them stood. */
function mergePickupLines(lines: QuotationLine[]): QuotationLine[] {
  const isPickup = (l: QuotationLine) =>
    (l.code === 'DOMESTIC_SHIPPING' && l.label === PICKUP_CARRIER_LABEL) || (l.code === 'LOCAL_PICKUP' && l.label.startsWith(PICKUP_ARRANGEMENT_LABEL));
  const at = lines.findIndex(isPickup);
  if (at < 0) return lines;
  const total = lines.filter(isPickup).reduce((sum, l) => sum + l.amount, 0);
  const merged: QuotationLine = { code: 'LOCAL_PICKUP', label: 'Pickup', amount: total };
  return lines.flatMap((l, i) => (i === at ? [merged] : isPickup(l) ? [] : [l]));
}

function mergeShippingHandling(lines: QuotationLine[]): QuotationLine[] {
  const isHandling = (l: QuotationLine) => l.code === 'HANDLING' && chargeKindOf({ code: l.code, description: l.label }) === 'SHIPPING_HANDLING';
  const handling = lines.filter(isHandling);
  const shippingAt = lines.findIndex((l) => l.code === 'INTERNATIONAL_SHIPPING');
  if (handling.length === 0 || shippingAt < 0) return lines;
  const shipping = lines[shippingAt]!;
  const estimated = !!shipping.estimated || handling.some((h) => h.estimated);
  const merged: QuotationLine = {
    code: 'INTERNATIONAL_SHIPPING',
    label: estimated ? 'International shipping (estimate)' : 'International shipping',
    amount: shipping.amount + handling.reduce((sum, h) => sum + h.amount, 0),
    ...(estimated ? { estimated } : {}),
  };
  return lines.flatMap((l, i) => (i === shippingAt ? [merged] : isHandling(l) ? [] : [l]));
}

/** Personal Shopper price differences (signed): the shop bill was higher (+) or lower (−) than the quoted product price. */
export const priceAdjustmentRule: PricingRule = (input) =>
  (input.priceAdjustments ?? []).filter((a) => a.amountInr !== 0).map((a) => line('PRICE_ADJUSTMENT', a.label, Math.round(a.amountInr)));

export const otherChargesRule: PricingRule = (input) =>
  (input.otherCharges ?? []).map((c) => line('OTHER', c.label, nonNegative(c.amountInr)));

/**
 * Taxes apply to the lines before them that are taxed for this customer: each line's place of supply decides (hub
 * services in Kerala for customers abroad; fees and the carrier inside India; never the Personal Shopper product cost, a
 * pure agent reimbursement), within the admin's GST switches. With a customer, GST is worked out exactly as the invoice
 * will: per line, on the value after the discount, CGST and SGST each rounded at half the rate. Without a customer,
 * the switches alone decide; with no GST settings in the context, every line before them counts.
 */
export const taxRule: PricingRule = (input, ctx, linesSoFar) => {
  const g = ctx.config.gst;
  const taxInput = linesSoFar.map((l) => ({ code: l.code, description: l.label, amount: l.amount }));
  // No tax line given: for a customer, GST is added on top by itself, from the GST settings, line by line (GST review F1.8),
  // so a quotation never turns GST-inclusive because nobody typed a rate. Nothing is added before the GSTIN is set.
  if (!input.taxes?.length) {
    if (!g || !ctx.tax || !gstReady(g)) return [];
    const parts = exactGstParts(taxInput, g, ctx.tax);
    const total = parts.cgst + parts.sgst + parts.igst;
    return total > 0 ? [line('TAX', gstLineLabel(parts), total)] : [];
  }
  const taxable = quotationTaxableInr(linesSoFar, g, ctx.tax);
  return input.taxes.map((t) => {
    if (t.amountInr !== undefined) return line('TAX', t.label, nonNegative(t.amountInr));
    const rate = nonNegative(t.ratePct);
    return line('TAX', t.label, g && ctx.tax ? exactGstInr(taxInput, g, ctx.tax, rate) : (taxable * rate) / 100);
  });
};

/** A discount the admin gives on the quotation: it comes before the tax, so GST is charged on the value after it. */
export const discountRule: PricingRule = (input) =>
  input.discountInr ? [line('DISCOUNT', 'Discount', -nonNegative(input.discountInr))] : [];

export const DEFAULT_RULES: PricingRule[] = [
  productValueRule,
  priceAdjustmentRule,
  serviceFeeRule,
  domesticShippingRule,
  localPickupRule,
  handlingRule,
  packagingRule,
  fragileProtectionRule,
  giftPreparationRule,
  storageRule,
  internationalShippingRule,
  shippingHandlingRule,
  otherChargesRule,
  discountRule,
  taxRule,
];

export interface PricingResult {
  lines: QuotationLine[];
  totalInr: number;
}

export function calculateQuotation(input: PricingInput, ctx: PricingContext, rules = DEFAULT_RULES): PricingResult {
  const lines: QuotationLine[] = [];
  for (const rule of rules) lines.push(...rule(input, ctx, lines));
  const totalInr = Math.max(0, lines.reduce((s, l) => s + l.amount, 0));
  return { lines, totalInr };
}

export function convertTotal(totalInr: number, currency: CurrencyCode, exchangeRates: Partial<Record<CurrencyCode, number>>) {
  if (currency === 'INR') return { amount: totalInr, rate: 1 };
  const rate = exchangeRates[currency];
  if (!rate) throw new Error(`No exchange rate configured for ${currency}`);
  return { amount: convertFromInr(totalInr, currency, rate), rate };
}

// ---------------------------------------------------------------------------
// Shipping estimates
// ---------------------------------------------------------------------------

export function volumetricWeightGrams(d: Dimensions, divisor = 5000): number {
  return Math.ceil(((d.lengthCm * d.widthCm * d.heightCm) / divisor) * 1000);
}

/** Chargeable weight rounded up to the next 0.5 kg, as carriers usually bill. */
export function chargeableWeightGrams(actualGrams: number, dims?: Dimensions, divisor = 5000): number {
  const vol = dims ? volumetricWeightGrams(dims, divisor) : 0;
  const w = Math.max(actualGrams, vol);
  return Math.ceil(w / 500) * 500;
}

export interface ShippingEstimate {
  carrierCode: string;
  carrierName: string;
  serviceLevel: string;
  chargeableWeightGrams: number;
  /** The carrier's charge (INR paise), before RootsLocker's shipping handling fee. */
  amountInr: number;
  /** Shipping handling fee (INR paise, whole rupees): present when a handling rule was given. */
  handlingFeeInr?: number;
  /** What the customer pays for shipping: carrier charge + handling fee (INR paise, whole rupees), as the calculator shows it. */
  shippingChargeInr?: number;
  estimatedDays: { min: number; max: number };
}

/**
 * Returns estimates for every enabled carrier that has a rate card for the destination.
 * An empty result means "quote on request" — never invent a price.
 */
export function estimateInternationalShipping(
  params: { weightGrams: number; dimensions?: Dimensions; country: string },
  carriers: CarrierConfig[],
  /** Platform handling rule (% and minimum). When given, each option also carries the handling fee and the shipping charge. */
  handling?: HandlingFeeRule,
): ShippingEstimate[] {
  const out: ShippingEstimate[] = [];
  if (!(params.weightGrams > 0)) return out;
  for (const c of carriers) {
    if (!isCarrierUsable(c)) continue;
    const zone = c.rateCard.find((z) => z.countries.includes(params.country.toUpperCase()));
    if (!zone) continue;
    const cwKg = chargeableWeightKg(params.weightGrams / 1000, params.dimensions, carrierWeightRule(c));
    const amountInr = zoneRateInr(zone, cwKg);
    if (amountInr === undefined) continue; // weight not covered by the rate card: quote on request
    out.push({
      carrierCode: c.code,
      carrierName: c.name,
      serviceLevel: c.serviceLevels[0]?.code ?? 'STANDARD',
      chargeableWeightGrams: Math.round(cwKg * 1000),
      amountInr,
      ...(handling ? withHandling(amountInr, c.shippingHandlingFeePct !== undefined && c.shippingHandlingFeePct >= 0 ? { ...handling, pct: c.shippingHandlingFeePct } : handling) : {}),
      estimatedDays: zone.estimatedDays,
    });
  }
  return out.sort((a, b) => a.amountInr - b.amountInr);
}

/** Same rounding as the calculator: whole-rupee carrier charge, handling on that, both whole rupees. */
function withHandling(amountInr: number, rule: HandlingFeeRule): Pick<ShippingEstimate, 'handlingFeeInr' | 'shippingChargeInr'> {
  const carrier = wholeRupees(amountInr);
  const handlingFeeInr = wholeRupees(shippingHandlingFee(carrier, rule));
  return { handlingFeeInr, shippingChargeInr: carrier + handlingFeeInr };
}

/** Rough combined dimension estimate for a consolidated parcel (sum of volumes → cube-ish box). */
export function estimateConsolidatedDimensions(dims: Dimensions[]): Dimensions | undefined {
  if (!dims.length) return undefined;
  const volume = dims.reduce((s, d) => s + d.lengthCm * d.widthCm * d.heightCm, 0) * 1.1;
  const longest = Math.max(...dims.map((d) => d.lengthCm));
  const side = Math.sqrt(volume / longest);
  return { lengthCm: Math.ceil(longest), widthCm: Math.ceil(side), heightCm: Math.ceil(side) };
}

export function storageFeeInr(receivedAt: string, now: Date, freeDays: number, perDayInr: number): number {
  const days = Math.floor((now.getTime() - new Date(receivedAt).getTime()) / 86_400_000);
  return Math.max(0, days - freeDays) * perDayInr;
}

/**
 * Storage for a whole locker. The fee is charged per locker per day, not per item: each item is free for
 * `freeDays`, and once the longest-stored item passes its free period the locker pays `perDayInr` a day,
 * however many items it holds. So the charge is that of the oldest item still waiting in the locker.
 */
export function lockerStorageFeeInr(receivedAts: string[], now: Date, freeDays: number, perDayInr: number): number {
  return receivedAts.reduce((max, r) => Math.max(max, storageFeeInr(r, now, freeDays, perDayInr)), 0);
}
