import type { PlatformConfig } from './config';
import { computeInvoiceTax, customerLocation, exactGstInr, type TaxContext, type TaxInputLine } from './gst';
import {
  discountRule,
  domesticShippingRule,
  estimateInternationalShipping,
  fragileProtectionRule,
  giftPreparationRule,
  handlingRule,
  localPickupRule,
  internationalShippingRule,
  otherChargesRule,
  packagingRule,
  productValueRule,
  serviceFeeRule,
  shippingHandlingRule,
  storageRule,
  type PricingContext,
  type PricingInput,
  type PricingRule,
} from './pricing';
import { estimateCustomsDuty, type DutyContentLine, type DutyEstimate } from './customs-duty';
import { estimateLabel, estimateShipment, type ParcelDimensionsCm } from './shipping-estimates';
import type { ShippingServiceType } from './site';
import type { QuotationLine } from './types';

/**
 * Staff shipping cost calculator (Admin → Operations → Shipping calculator).
 *
 * Staff describe a parcel and the extras the customer wants; every service RootsLocker could charge for it is listed
 * with its price from the platform configuration, each can be switched on or off, and GST is worked out exactly as the
 * quotation and the invoice will (the same pricing rules and place-of-supply rules). Nothing is saved: it is a quote
 * for a conversation with the customer, and the PDF is a printable copy of it.
 *
 * All amounts are INR paise.
 */

export const CALCULATOR_SERVICE_KEYS = [
  'INTERNATIONAL_SHIPPING',
  'SHIPPING_HANDLING',
  'FORWARDING',
  'RECEIVING',
  'REPACK',
  'FRAGILE_PROTECTION',
  'GIFT_PREPARATION',
  'STORAGE',
  'PRODUCT',
  'PERSONAL_SHOPPING',
  'DOMESTIC_SHIPPING',
  'LOCAL_PICKUP',
  'CONCIERGE',
  'INSURANCE',
  'OTHER',
] as const;
export type CalculatorServiceKey = (typeof CALCULATOR_SERVICE_KEYS)[number];

/** Optional extras the customer must ask for: listed with their price but off until staff tick them. */
const OFF_BY_DEFAULT: readonly CalculatorServiceKey[] = ['REPACK', 'GIFT_PREPARATION', 'CONCIERGE'];

export interface StaffCalculatorInput {
  /** Destination country (ISO 2). */
  country: string;
  /**
   * Where the customer is billed, for GST: the destination country when absent. A customer in India (e.g. family
   * sending a parcel abroad) gives their state, and their GSTIN when registered.
   */
  billing?: { country: string; state?: string; gstin?: string };
  actualWeightKg: number;
  dimensionsCm?: ParcelDimensionsCm;
  /** The shipping option chosen from `options` (its id). Absent: the cheapest priced option. */
  optionId?: string;
  /** A carrier charge staff were quoted (INR paise): replaces the option's charge. */
  carrierChargeOverrideInr?: number;
  /** Items received into the locker (the receiving fee is per item, when configured). */
  itemCount?: number;
  /** Days the parcel has been (or will be) in storage; only days after the free period are charged. */
  storageDays?: number;
  fragileItems?: number;
  /** Personal Shopper: the product price (adds the product cost and the personal shopping fee). */
  productValueInr?: number;
  domesticShippingInr?: number;
  /** Pickups arranged for this parcel (the configured arrangement fee per pickup). */
  localPickups?: number;
  /** The courier's actual charge for the pickups (INR paise). */
  pickupCarrierInr?: number;
  /** Insurance premium agreed with the customer (no insurance rate is configured, so staff enter it). */
  insuranceInr?: number;
  /** Declared value of the contents, printed on the quote (the sum of `contents` when they are given). */
  declaredValueInr?: number;
  /** What is in the parcel, by duty category, for the customs duty estimate. */
  contents?: DutyContentLine[];
  /** Sent as a personal gift (destination gift allowances apply to the duty estimate). */
  gift?: boolean;
  otherCharges?: { label: string; amountInr: number }[];
  discountInr?: number;
  /** Services switched on (true) or off (false) by staff; others follow the defaults. */
  selected?: Partial<Record<CalculatorServiceKey, boolean>>;
  /** Add GST (default true). */
  applyGst?: boolean;
}

export interface CalculatorShippingOption {
  id: string;
  label: string;
  carrierCode?: string;
  serviceType?: ShippingServiceType;
  /** The carrier's charge without fuel (INR paise): the shipping handling fee is worked out on it, as on the website. */
  carrierInr: number;
  /** Fuel surcharge (INR paise), when the rate card has one. */
  fuelInr: number;
  fuelPct?: number;
  chargeableWeightKg?: number;
  transitDays?: { min: number; max: number };
  /** Where the price comes from: a verified rate, our own rate card, a published benchmark or a range. */
  source: 'verified_quote' | 'configured_estimate' | 'published_tariff_benchmark' | 'estimated_range';
  /** A range between two published weights: the upper bound is used, so the quote does not fall short. */
  range?: { fromKg: number; toKg: number };
}

export interface CalculatorService {
  key: CalculatorServiceKey;
  label: string;
  /** What it costs for this parcel (INR paise), 0 when it does not apply. */
  amountInr: number;
  /** It can be charged for this parcel (a price is configured and the inputs call for it). */
  available: boolean;
  selected: boolean;
  /** How the price was worked out, for staff. */
  basis: string;
  lines: QuotationLine[];
}

export interface StaffCalculatorResult {
  options: CalculatorShippingOption[];
  option?: CalculatorShippingOption;
  services: CalculatorService[];
  /** The quote: the selected services, the discount and GST. */
  lines: QuotationLine[];
  subtotalInr: number;
  discountInr: number;
  gst: { applied: boolean; totalInr: number; cgstInr: number; sgstInr: number; igstInr: number; taxableInr: number; zeroRatedInr: number; label: string };
  totalInr: number;
  billing: { country: string; state?: string; gstin?: string; abroad: boolean };
  validityDays: number;
  /** Approximate destination duty and import tax: paid by the recipient on arrival, never part of `totalInr`. */
  duty?: DutyEstimate;
}

export type CalculatorConfig = Pick<
  PlatformConfig,
  | 'personalShoppingFeePct'
  | 'minimumServiceFeeInr'
  | 'handlingFeeInr'
  | 'packagingFeeInr'
  | 'repackFeeInr'
  | 'fragileProtectionPerItemInr'
  | 'giftPackagingFromInr'
  | 'localPickupFeeInr'
  | 'conciergeFeeFromInr'
  | 'shippingHandlingFeePct'
  | 'shippingHandlingFeeMinInr'
  | 'freeStorageDays'
  | 'storageFeePerDayInr'
  | 'quotationValidityDays'
  | 'carriers'
  | 'gst'
> & Partial<Pick<PlatformConfig, 'customsDuty' | 'exchangeRates'>>;

const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const sum = (lines: QuotationLine[]) => lines.reduce((s, l) => s + l.amount, 0);
const whole = (n: number | undefined) => Math.max(0, Math.floor(n ?? 0));

/** Every shipping option the platform can price for this parcel: the website calculator's services plus each carrier rate card. */
export function calculatorShippingOptions(
  input: Pick<StaffCalculatorInput, 'country' | 'actualWeightKg' | 'dimensionsCm'>,
  config: Pick<CalculatorConfig, 'carriers' | 'shippingHandlingFeePct' | 'shippingHandlingFeeMinInr'>,
  stage: string,
  today?: Date,
): CalculatorShippingOption[] {
  if (!(input.actualWeightKg > 0)) return [];
  const country = input.country.toUpperCase();
  const handlingFee = { pct: config.shippingHandlingFeePct, minInr: config.shippingHandlingFeeMinInr };
  const est = estimateShipment(
    { destinationCountry: country, actualWeightKg: input.actualWeightKg, dimensionsCm: input.dimensionsCm, contents: 'GENERAL', service: 'COMPARE' },
    { stage, handlingFee, carriers: config.carriers, ...(today ? { today } : {}) },
  );
  const out: CalculatorShippingOption[] = [];
  for (const s of est.services) {
    if (s.estimateType === 'quote_required' || s.carrierAmountInr === undefined) continue;
    const isRange = s.estimateType === 'estimated_range' && s.carrierAmountMaxInr !== undefined;
    const carrierInr = isRange ? s.carrierAmountMaxInr! : s.carrierAmountInr;
    const fuelInr = (isRange ? s.fuelSurcharge?.amountMaxInr : s.fuelSurcharge?.amountInr) ?? 0;
    out.push({
      id: `svc:${s.serviceType}:${s.carrierCode ?? 'any'}`,
      label: estimateLabel(s) || s.serviceType,
      carrierCode: s.carrierCode,
      serviceType: s.serviceType,
      carrierInr,
      fuelInr,
      ...(s.fuelSurcharge ? { fuelPct: s.fuelSurcharge.pct } : {}),
      chargeableWeightKg: s.chargeableWeightKg,
      transitDays: { min: s.transit.min, max: s.transit.max },
      source: s.estimateType,
      ...(isRange && s.rangeFromKg !== undefined && s.rangeToKg !== undefined ? { range: { fromKg: s.rangeFromKg, toKg: s.rangeToKg } } : {}),
    });
  }
  // Each enabled carrier's own rate card, so staff can compare carriers the website does not show (it shows the cheapest).
  for (const e of estimateInternationalShipping({ weightGrams: Math.round(input.actualWeightKg * 1000), dimensions: input.dimensionsCm, country }, config.carriers)) {
    if (out.some((o) => o.carrierCode === e.carrierCode)) continue;
    const carrier = config.carriers.find((c) => c.code === e.carrierCode);
    out.push({
      id: `carrier:${e.carrierCode}`,
      label: [e.carrierName, carrier?.serviceLevels[0]?.name].filter(Boolean).join(' · '),
      carrierCode: e.carrierCode,
      serviceType: carrier?.serviceType,
      carrierInr: e.amountInr,
      fuelInr: 0,
      chargeableWeightKg: e.chargeableWeightGrams / 1000,
      transitDays: e.estimatedDays,
      source: 'configured_estimate',
    });
  }
  return out.sort((a, b) => a.carrierInr + a.fuelInr - (b.carrierInr + b.fuelInr));
}

/** Where the customer is billed, for GST: the destination unless staff said otherwise. */
function billingOf(input: StaffCalculatorInput) {
  const country = (input.billing?.country || input.country).toUpperCase();
  const state = country === 'IN' ? input.billing?.state || undefined : undefined;
  const gstin = country === 'IN' ? input.billing?.gstin?.trim().toUpperCase() || undefined : undefined;
  return { country, ...(state ? { state } : {}), ...(gstin ? { gstin } : {}), abroad: country !== 'IN' };
}

export function staffShippingQuote(input: StaffCalculatorInput, config: CalculatorConfig, opts: { stage: string; today?: Date }): StaffCalculatorResult {
  const options = calculatorShippingOptions(input, config, opts.stage, opts.today);
  const option = (input.optionId && options.find((o) => o.id === input.optionId)) || options[0];
  const ctx: PricingContext = { config };
  const run = (rule: PricingRule, fragment: PricingInput) => rule(fragment, ctx, []);

  const override = input.carrierChargeOverrideInr !== undefined && input.carrierChargeOverrideInr > 0 ? Math.round(input.carrierChargeOverrideInr) : undefined;
  const carrierInr = override ?? option?.carrierInr ?? 0;
  const fuelInr = override !== undefined ? 0 : (option?.fuelInr ?? 0);
  const carrierCode = option?.carrierCode;
  // A price from a rate card is an estimate; a charge staff typed in (a carrier's own quote) is not.
  const estimated = override === undefined;
  const fuelText = fuelInr ? (option?.fuelPct ? `, incl. ${option.fuelPct}% fuel surcharge` : ', incl. fuel surcharge') : '';
  const via = override !== undefined ? `${option?.label ?? 'carrier'}, quoted price` : `${option?.label ?? 'carrier'}${fuelText}`;
  const intlLines = carrierInr > 0
    ? run(internationalShippingRule, { internationalShippingInr: carrierInr + fuelInr, internationalShippingEstimated: estimated }).map((l) => ({ ...l, label: `${l.label} — ${via}` }))
    : [];
  // As on the website: the handling fee is a % of the carrier's charge (fuel excluded), with the platform minimum.
  const handlingLines = carrierInr > 0 ? run(shippingHandlingRule, { applyShippingHandlingFee: true, internationalShippingInr: carrierInr, internationalShippingEstimated: estimated, carrierCode }) : [];
  const handlingPct = config.carriers.find((c) => c.code === carrierCode)?.shippingHandlingFeePct ?? config.shippingHandlingFeePct;

  const items = whole(input.itemCount);
  const receivingOnce = run(handlingRule, { applyHandlingFee: true });
  const receivingLines = items > 0 ? receivingOnce.map((l) => ({ ...l, label: `Receiving fee (${items} × ${rupees(l.amount)})`, amount: l.amount * items })) : [];

  const storageDays = whole(input.storageDays);
  const chargedDays = Math.max(0, storageDays - config.freeStorageDays);
  const storageLines = run(storageRule, { storageFeeInr: chargedDays * config.storageFeePerDayInr }).map((l) => ({ ...l, label: `Extended storage (${chargedDays} day${chargedDays === 1 ? '' : 's'} × ${rupees(config.storageFeePerDayInr)})` }));

  const product = input.productValueInr && input.productValueInr > 0 ? Math.round(input.productValueInr) : 0;
  const insurance = input.insuranceInr && input.insuranceInr > 0 ? Math.round(input.insuranceInr) : 0;
  const others = (input.otherCharges ?? []).filter((c) => c.amountInr > 0 && c.label.trim()).map((c) => ({ label: c.label.trim(), amountInr: Math.round(c.amountInr) }));
  const fragile = whole(input.fragileItems);
  const pickups = whole(input.localPickups);
  const pickupCarrier = input.pickupCarrierInr && input.pickupCarrierInr > 0 ? Math.round(input.pickupCarrierInr) : 0;
  const pickupFee = config.localPickupFeeInr ?? 0;
  const pickupLines = run(localPickupRule, { localPickups: pickups, pickupCarrierInr: pickupCarrier });
  const concierge = config.conciergeFeeFromInr > 0 ? [{ code: 'OTHER' as const, label: 'Local sourcing & concierge (from)', amount: config.conciergeFeeFromInr }] : [];

  const build: [CalculatorServiceKey, string, QuotationLine[], boolean, string][] = [
    ['INTERNATIONAL_SHIPPING', 'International shipping', intlLines, carrierInr > 0, override !== undefined ? 'Carrier charge entered by staff' : option ? `${option.label}${option.chargeableWeightKg ? `, ${option.chargeableWeightKg} kg chargeable` : ''}${option.range ? ` (range ${option.range.fromKg}–${option.range.toKg} kg, upper price used)` : ''}` : 'No rate card covers this parcel: enter the carrier charge'],
    ['SHIPPING_HANDLING', 'Shipping handling fee', handlingLines, handlingLines.length > 0, `${handlingPct}% of the carrier charge, minimum ${rupees(config.shippingHandlingFeeMinInr)}`],
    ['FORWARDING', 'Forwarding & consolidation', run(packagingRule, { applyPackagingFee: true, carrierCode }), true, 'Once per outbound shipment'],
    ['RECEIVING', 'Receiving fee', receivingLines, items > 0 && receivingOnce.length > 0, config.handlingFeeInr > 0 ? `${rupees(config.handlingFeeInr)} per item received` : 'Included in forwarding (no receiving fee configured)'],
    ['REPACK', 'Repacking (remove seller boxes)', run(packagingRule, { repack: true }), config.repackFeeInr > 0, 'Once per shipment, on request'],
    ['FRAGILE_PROTECTION', 'Extra protection for fragile items', run(fragileProtectionRule, { fragileProtectionItems: fragile }), fragile > 0 && config.fragileProtectionPerItemInr > 0, `${rupees(config.fragileProtectionPerItemInr)} per item`],
    ['GIFT_PREPARATION', 'Gift preparation', run(giftPreparationRule, { giftPreparation: true }), config.giftPackagingFromInr > 0, 'Starting price'],
    ['STORAGE', 'Extended storage', storageLines, chargedDays > 0 && config.storageFeePerDayInr > 0, `${config.freeStorageDays} days free, then ${rupees(config.storageFeePerDayInr)} a day`],
    ['PRODUCT', 'Product cost (Personal Shopper)', run(productValueRule, { productValueInr: product, productLabel: 'Product price (incl. GST, as expected)' }), product > 0, 'Paid to the shop on the customer’s behalf (no GST on it)'],
    ['PERSONAL_SHOPPING', 'Personal shopping fee', product > 0 ? run(serviceFeeRule, { applyServiceFee: true, productValueInr: product }) : [], product > 0, `${config.personalShoppingFeePct}% of the product price, minimum ${rupees(config.minimumServiceFeeInr)}`],
    ['DOMESTIC_SHIPPING', 'India domestic shipping', run(domesticShippingRule, { domesticShippingInr: input.domesticShippingInr && input.domesticShippingInr > 0 ? Math.round(input.domesticShippingInr) : 0 }), (input.domesticShippingInr ?? 0) > 0, 'Seller to our hub, as entered'],
    ['LOCAL_PICKUP', 'Pickup (carrier charge + arrangement fee)', pickupLines, pickupLines.length > 0, `Carrier charge as entered${pickupFee > 0 ? `, plus ${rupees(pickupFee)} arrangement fee per pickup` : ' (no arrangement fee configured)'}`],
    ['CONCIERGE', 'Local sourcing & concierge', concierge, concierge.length > 0, 'Starting price per request'],
    ['INSURANCE', 'Shipment insurance', insurance ? run(otherChargesRule, { otherCharges: [{ label: 'Shipment insurance', amountInr: insurance }] }) : [], insurance > 0, 'Premium as entered'],
    ['OTHER', 'Other charges', run(otherChargesRule, { otherCharges: others }), others.length > 0, 'As entered'],
  ];

  const services: CalculatorService[] = build.map(([key, label, lines, available, basis]) => {
    const wanted = input.selected?.[key];
    const selected = available && (wanted ?? !OFF_BY_DEFAULT.includes(key));
    return { key, label, amountInr: available ? sum(lines) : 0, available, selected, basis, lines: available ? lines : [] };
  });

  const chosen = services.filter((s) => s.selected).flatMap((s) => s.lines);
  const subtotalInr = sum(chosen);
  // The discount comes before GST, so GST is charged on the value after it (as on a quotation).
  const discount = run(discountRule, { discountInr: Math.min(Math.max(0, Math.round(input.discountInr ?? 0)), subtotalInr) });
  const billing = billingOf(input);
  const tax: TaxContext = { customer: customerLocation(billing.country, billing.state, billing.gstin) };
  // A state given as a GST code ("32") is used as is.
  if (billing.state && /^\d{2}$/.test(billing.state)) tax.customer = { ...tax.customer, stateCode: billing.state };

  const applyGst = input.applyGst !== false;
  const taxInput: TaxInputLine[] = [...chosen, ...discount].map((l) => ({ code: l.code, description: l.label, amount: l.amount }));
  const gstInr = applyGst && chosen.length ? exactGstInr(taxInput, config.gst, tax) : 0;
  const rates = new Set([config.gst.defaultRatePct, ...chosen.map((l) => config.gst.rateByCode[l.code] ?? config.gst.defaultRatePct)]);
  const gstLabel = rates.size === 1 ? `GST (${config.gst.defaultRatePct}%)` : 'GST';
  const taxLines: QuotationLine[] = gstInr > 0 ? [{ code: 'TAX', label: gstLabel, amount: gstInr }] : [];
  const split = chosen.length ? computeInvoiceTax([...taxInput, ...taxLines.map((l) => ({ code: l.code, description: l.label, amount: l.amount }))], config.gst, tax) : undefined;
  const zeroRatedInr = split ? split.lines.filter((l) => l.taxStatus === 'EXPORT').reduce((s, l) => s + l.taxableValue, 0) : 0;
  const taxableInr = split ? split.lines.filter((l) => l.taxStatus === 'INTRA_STATE' || l.taxStatus === 'INTER_STATE').reduce((s, l) => s + l.taxableValue, 0) : 0;

  const lines = [...chosen, ...discount, ...taxLines];
  const duty = config.customsDuty?.enabled ? calculatorDuty(input, config, carrierInr + fuelInr, carrierCode, insurance) : undefined;
  return {
    options,
    ...(option ? { option } : {}),
    services,
    lines,
    subtotalInr,
    discountInr: -sum(discount),
    gst: {
      applied: applyGst,
      totalInr: gstInr,
      cgstInr: gstInr > 0 ? (split?.totals.cgst ?? 0) : 0,
      sgstInr: gstInr > 0 ? (split?.totals.sgst ?? 0) : 0,
      igstInr: gstInr > 0 ? (split?.totals.igst ?? 0) : 0,
      taxableInr: applyGst ? taxableInr : 0,
      zeroRatedInr: applyGst ? zeroRatedInr : 0,
      label: gstLabel,
    },
    totalInr: Math.max(0, sum(lines)),
    billing,
    validityDays: config.quotationValidityDays,
    ...(duty ? { duty } : {}),
  };
}

/** The parcel's contents for duty: the listed contents, else the declared value as "other goods". */
export function calculatorContents(input: Pick<StaffCalculatorInput, 'contents' | 'declaredValueInr'>): DutyContentLine[] {
  const listed = (input.contents ?? []).filter((c) => c.valueInr > 0).map((c) => ({ category: c.category, valueInr: Math.round(c.valueInr) }));
  if (listed.length) return listed;
  return input.declaredValueInr && input.declaredValueInr > 0 ? [{ category: 'other', valueInr: Math.round(input.declaredValueInr) }] : [];
}

function calculatorDuty(input: StaffCalculatorInput, config: CalculatorConfig, shippingInr: number, carrierCode: string | undefined, insuranceInr: number): DutyEstimate {
  const dutiesIncluded = !!carrierCode && !!config.carriers.find((c) => c.code === carrierCode)?.dutiesIncluded;
  return estimateCustomsDuty(
    { country: input.country, contents: calculatorContents(input), shippingInr, insuranceInr, gift: input.gift, dutiesIncluded },
    config.customsDuty!,
    config.exchangeRates,
  );
}
