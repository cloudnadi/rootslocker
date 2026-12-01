import type { CarrierConfig, RateCardZone } from './config';
import { gstShippingScope } from './gst';
import { getCountry } from './countries';
import { isDatasetUsable, RATE_DATASETS, type RateDataset } from './shipping-rates';
import {
  CONTENTS_REQUIRING_REVIEW,
  POSTCODE_OPTIONAL,
  SHIPPING_SERVICE_TYPES,
  TRANSIT_ESTIMATES,
  type ParcelContents,
  type ShippingServiceType,
} from './site';

/**
 * Shipping fee estimate engine (pure, framework-free). Given a parcel and destination it returns,
 * per shipping service, either a priced estimate with its provenance or "quote required".
 * It NEVER invents a price: a weight with no exact row is never given a single made-up figure. When
 * the rows either side of it exist, the result is a labelled range between those two published
 * prices ("estimated_range"); otherwise the customer is asked for a quote.
 */

export const ESTIMATE_TYPES = ['verified_quote', 'published_tariff_benchmark', 'configured_estimate', 'estimated_range', 'quote_required'] as const;
export type EstimateType = (typeof ESTIMATE_TYPES)[number];

export interface ParcelDimensionsCm {
  lengthCm: number;
  widthCm: number;
  heightCm: number;
}

export interface ShipmentEstimateInput {
  originPin?: string;
  destinationCountry: string;
  destinationPostcode?: string;
  actualWeightKg: number;
  dimensionsCm?: ParcelDimensionsCm;
  contents: ParcelContents;
  service: ShippingServiceType | 'COMPARE';
  /** Declared value, informational (insurance/documentation); does not change the shipping rate. */
  shipmentValue?: { amount: number; currency: string };
}

export interface HandlingFeeRule {
  /** Percentage of the carrier shipping cost. */
  pct: number;
  /** Minimum fee, INR paise. */
  minInr: number;
}

export interface EstimateContext {
  /** Deployment stage (local | test | dev | staging | production) — gates unvalidated data. */
  stage: string;
  handlingFee: HandlingFeeRule;
  /** Admin-configured carrier rate cards (PlatformConfig.carriers): "configured estimates". */
  carriers?: CarrierConfig[];
  datasets?: RateDataset[];
  today?: Date;
}

export type QuoteRequiredReason = 'NO_RATE_DATA' | 'WEIGHT_NOT_COVERED' | 'DESTINATION_NOT_COVERED';

export interface ServiceEstimate {
  serviceType: ShippingServiceType;
  estimateType: EstimateType;
  currency: 'INR';
  carrierName?: string;
  /** Carrier code (e.g. INDIA_POST): lets the all-in total use that carrier's own forwarding fee. */
  carrierCode?: string;
  /** Customer-facing name of the offer, from the rate card. Shown instead of "carrier · service" when set. */
  displayName?: string;
  /** "Not included" lines written in the rate card (`excludes`). When present they replace the standard list on the website. */
  excludedText?: string[];
  serviceName?: string;
  /** Carrier shipping cost (INR paise) — the carrier's charge, not ours. For a range, the lower bound. */
  carrierAmountInr?: number;
  /** Ranges only ("estimated_range"): the upper bounds. The exact weight step has no published rate. */
  carrierAmountMaxInr?: number;
  handlingFeeMaxInr?: number;
  totalBeforeTaxesMaxInr?: number;
  /** Ranges only: the published weight steps the range runs between (kg). */
  rangeFromKg?: number;
  rangeToKg?: number;
  /** The carrier's fuel surcharge as its own line (INR paise). Absent when the carrier's % is not on file. */
  fuelSurcharge?: { pct: number; asOf: string; amountInr: number; amountMaxInr?: number };
  /** The rate already includes the carrier's fuel surcharge. */
  fuelIncluded?: boolean;
  /** The carrier bills in steps of this many kg (the chargeable weight is rounded up to one). */
  weightStepKg?: number;
  /** RootsLocker handling fee (INR paise), shown separately from the carrier charge. */
  handlingFeeInr?: number;
  /** Carrier amount + handling fee, before taxes, duties and other exclusions. */
  totalBeforeTaxesInr?: number;
  /** Chargeable weight used for the rate (kg), and whether carrier rules for it are verified. */
  chargeableWeightKg?: number;
  volumetricWeightKg?: number;
  volumetricDivisor?: number;
  chargeableWeightConfirmed: boolean;
  rateSource?: { title: string; url?: string };
  lastUpdated?: string;
  validUntil?: string;
  /** True when the amounts are an illustration (benchmark or configured estimate), not a quote. */
  illustrative: boolean;
  quoteRequiredReason?: QuoteRequiredReason;
  /** Message keys (translated by the website). */
  included: string[];
  excluded: string[];
  /** Free-text extra charges from the rate card (e.g. "₹750 per electronic item"). */
  extraCharges?: string[];
  /** Destination customs duty / import taxes are included in the carrier charge. */
  dutiesIncluded?: boolean;
  transit: (typeof TRANSIT_ESTIMATES)[ShippingServiceType];
}

/** Used to show how a parcel is billed when no carrier rule applies (most carriers use 5000 and 0.5 kg). */
export const DEFAULT_WEIGHT_RULE = { divisor: 5000, roundUpToKg: 0.5 } as const;

/** How the parcel is billed: actual vs volumetric weight, rounded up to the carrier's step. */
export interface BillingWeights {
  actualKg: number;
  volumetricKg?: number;
  divisor: number;
  stepKg: number;
  chargeableKg: number;
}

export interface ShipmentEstimateResult {
  billing: BillingWeights;
  actualWeightKg: number;
  volumeCm3?: number;
  services: ServiceEstimate[];
  /** Reasons a person must review the shipment before a confirmed quote (message keys). */
  reviewReasons: string[];
}

export interface ValidationIssue {
  field: keyof ShipmentEstimateInput | 'lengthCm' | 'widthCm' | 'heightCm' | 'originPin';
  code: string;
}

const MAX_KG = 70;
/** Typed weights go in 0.5 kg steps (0.5, 1, 1.5 …): carriers bill in 0.5 kg or whole-kilo steps, so finer weights only add noise. */
export const WEIGHT_STEP_KG = 0.5;
const MAX_SIDE_CM = 300;
const PIN_CODE = /^[1-9]\d{5}$/;

/** Validates calculator / quote input. Shared by the browser and the server. */
export function validateShipmentInput(input: Partial<ShipmentEstimateInput>, opts: { requireOriginPin?: boolean; requirePostcode?: boolean } = {}): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const country = input.destinationCountry ? getCountry(input.destinationCountry) : undefined;
  if (!country || country.code === 'IN') issues.push({ field: 'destinationCountry', code: 'required' });
  if (opts.requireOriginPin && !input.originPin) issues.push({ field: 'originPin', code: 'required' });
  if (input.originPin && !PIN_CODE.test(input.originPin.trim())) issues.push({ field: 'originPin', code: 'invalidPin' });
  const postcode = input.destinationPostcode?.trim();
  if (country && !postcode && opts.requirePostcode && !POSTCODE_OPTIONAL.has(country.code)) issues.push({ field: 'destinationPostcode', code: 'required' });
  if (country && postcode && country.postalCodePattern && !new RegExp(country.postalCodePattern).test(postcode)) {
    issues.push({ field: 'destinationPostcode', code: 'invalidPostcode' });
  }
  const w = input.actualWeightKg;
  if (typeof w !== 'number' || !Number.isFinite(w) || w <= 0) issues.push({ field: 'actualWeightKg', code: 'positive' });
  else if (w > MAX_KG) issues.push({ field: 'actualWeightKg', code: 'tooHeavy' });
  else if (Math.abs(w / WEIGHT_STEP_KG - Math.round(w / WEIGHT_STEP_KG)) > 1e-9) issues.push({ field: 'actualWeightKg', code: 'halfKgSteps' });
  if (input.dimensionsCm) {
    for (const k of ['lengthCm', 'widthCm', 'heightCm'] as const) {
      const v = input.dimensionsCm[k];
      if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) issues.push({ field: k, code: 'positive' });
      else if (v > MAX_SIDE_CM) issues.push({ field: k, code: 'tooLarge' });
    }
  }
  if (!input.contents) issues.push({ field: 'contents', code: 'required' });
  if (!input.service) issues.push({ field: 'service', code: 'required' });
  if (input.shipmentValue && !(input.shipmentValue.amount >= 0)) issues.push({ field: 'shipmentValue', code: 'positive' });
  return issues;
}

/** Handling fee = max(carrier cost × pct, minimum). INR paise in and out. */
/** Rounds INR paise to the nearest whole rupee (still expressed in paise). */
export const wholeRupees = (paise: number) => Math.round(paise / 100) * 100;

export function shippingHandlingFee(carrierAmountInr: number, rule: HandlingFeeRule): number {
  if (!(carrierAmountInr >= 0)) throw new Error('Carrier amount must be a non-negative number');
  return Math.max(Math.round((carrierAmountInr * rule.pct) / 100), rule.minInr);
}

/** Volumetric weight (kg) = L × W × H (cm) ÷ divisor, rounded to 2 decimals for display. */
export function volumetricWeightKg(d: ParcelDimensionsCm, divisor: number): number {
  return Math.round(((d.lengthCm * d.widthCm * d.heightCm) / divisor) * 100) / 100;
}

/** Chargeable weight (kg) = max(actual, volumetric), rounded UP to the carrier's step. */
export function chargeableWeightKg(actualKg: number, d: ParcelDimensionsCm | undefined, rule: { divisor: number; roundUpToKg: number }): number {
  const vol = d ? (d.lengthCm * d.widthCm * d.heightCm) / rule.divisor : 0;
  const raw = Math.max(actualKg, vol);
  // Guard against floating point noise (e.g. 2.0000000001 → 2.5).
  return Math.ceil(Math.round((raw / rule.roundUpToKg) * 1e6) / 1e6) * rule.roundUpToKg;
}

/**
 * Carrier price for a chargeable weight from an admin rate card zone (INR paise), or undefined
 * when the zone does not cover that weight. Weight steps: the first step whose `upToKg` is at or
 * above the weight. Straight line: base + per kg × weight. Never extrapolates past the last step.
 */
export function zoneRateInr(zone: RateCardZone, chargeableKg: number): number | undefined {
  if (zone.steps?.length) {
    const step = [...zone.steps].sort((a, b) => a.upToKg - b.upToKg).find((s) => chargeableKg <= s.upToKg + 1e-9);
    if (!step || (step.fromKg !== undefined && chargeableKg < step.fromKg - 1e-9)) return undefined;
    if (step.ratePerKgInr !== undefined) return Math.round(step.ratePerKgInr * chargeableKg);
    return step.amountInr;
  }
  if (zone.baseInr === undefined || zone.perKgInr === undefined) return undefined;
  return Math.round(zone.baseInr + zone.perKgInr * chargeableKg);
}

/** Carrier rounding rule for admin rate cards. */
export const carrierWeightRule = (c: Pick<CarrierConfig, 'volumetricDivisor' | 'weightStepKg'>) => ({ divisor: c.volumetricDivisor, roundUpToKg: c.weightStepKg ?? 0.5 });

/** Default service type for the standard carrier codes (custom services set `serviceType`). */
export const CARRIER_SERVICE_TYPE: Record<string, ShippingServiceType> = {
  INDIA_POST: 'ECONOMY',
  DHL: 'EXPRESS',
  FEDEX: 'EXPRESS',
  UPS: 'EXPRESS',
};

export const carrierServiceType = (c: Pick<CarrierConfig, 'code' | 'serviceType'>): ShippingServiceType | undefined => c.serviceType ?? CARRIER_SERVICE_TYPE[c.code];

/** A carrier's rates can be used: enabled and not past `validUntil` (inclusive, end of day UTC). */
export function isCarrierUsable(c: Pick<CarrierConfig, 'enabled' | 'validUntil'>, today = new Date()): boolean {
  if (!c.enabled) return false;
  return !c.validUntil || new Date(`${c.validUntil}T23:59:59Z`) >= today;
}

/** The handling fee rule for one carrier: its own % from the provider list when set, else the context's rule. */
export function carrierHandlingRule(ctx: Pick<EstimateContext, 'handlingFee' | 'carriers'>, carrierCode?: string): HandlingFeeRule {
  const own = carrierCode ? ctx.carriers?.find((c) => c.code === carrierCode)?.shippingHandlingFeePct : undefined;
  return own !== undefined && own >= 0 ? { ...ctx.handlingFee, pct: own } : ctx.handlingFee;
}

const BASE_EXCLUDED = ['dutiesTaxes', 'domesticDelivery', 'insurance', 'consolidation', 'packaging'];

function priced(
  serviceType: ShippingServiceType,
  estimateType: Exclude<EstimateType, 'quote_required'>,
  carrierAmountInr: number,
  ctx: EstimateContext,
  extra: Partial<ServiceEstimate>,
  opts: { maxCarrierAmountInr?: number; fuel?: { pct: number; asOf: string } } = {},
): ServiceEstimate {
  // Every amount in an estimate is whole rupees (paise are kept as a multiple of 100), so the same price
  // reads the same everywhere and a total is exactly the sum of the lines above it.
  carrierAmountInr = wholeRupees(carrierAmountInr);
  // A carrier can have its own handling % (e.g. India Post 12.5%); the platform minimum always applies.
  const handlingRule = carrierHandlingRule(ctx, extra.carrierCode);
  const handlingFeeInr = wholeRupees(shippingHandlingFee(carrierAmountInr, handlingRule));
  const fuelOf = (amount: number) => (opts.fuel ? wholeRupees((wholeRupees(amount) * opts.fuel.pct) / 100) : 0);
  if (opts.fuel && !(opts.fuel.pct > 0)) opts = { ...opts, fuel: undefined }; // a 0% or missing surcharge is hidden, never shown as "0%"
  const fuelInr = fuelOf(carrierAmountInr);
  const out: ServiceEstimate = {
    serviceType,
    estimateType,
    currency: 'INR',
    carrierAmountInr,
    handlingFeeInr,
    totalBeforeTaxesInr: carrierAmountInr + handlingFeeInr + fuelInr,
    illustrative: estimateType !== 'verified_quote',
    chargeableWeightConfirmed: false,
    included: opts.fuel ? ['carrierBaseRate', 'fuelSurcharge', 'handlingFee'] : ['carrierBaseRate', 'handlingFee'],
    excluded: estimateType === 'published_tariff_benchmark' || estimateType === 'estimated_range' ? [opts.fuel ? 'otherCarrierSurcharges' : 'carrierSurcharges', 'remoteArea', ...BASE_EXCLUDED] : BASE_EXCLUDED,
    transit: TRANSIT_ESTIMATES[serviceType],
    ...extra,
  };
  if (opts.fuel) out.fuelSurcharge = { pct: opts.fuel.pct, asOf: opts.fuel.asOf, amountInr: fuelInr };
  if (opts.maxCarrierAmountInr !== undefined) {
    const max = wholeRupees(opts.maxCarrierAmountInr);
    const handlingMax = wholeRupees(shippingHandlingFee(max, handlingRule));
    const fuelMax = fuelOf(max);
    out.carrierAmountMaxInr = max;
    out.handlingFeeMaxInr = handlingMax;
    out.totalBeforeTaxesMaxInr = max + handlingMax + fuelMax;
    if (out.fuelSurcharge) out.fuelSurcharge.amountMaxInr = fuelMax;
  }
  return out;
}

function quoteRequired(serviceType: ShippingServiceType, reason: QuoteRequiredReason, extra: Partial<ServiceEstimate> = {}): ServiceEstimate {
  return {
    serviceType,
    estimateType: 'quote_required',
    currency: 'INR',
    illustrative: false,
    chargeableWeightConfirmed: false,
    quoteRequiredReason: reason,
    included: [],
    excluded: [],
    transit: TRANSIT_ESTIMATES[serviceType],
    ...extra,
  };
}

function billingWeights(input: ShipmentEstimateInput, rule: { divisor: number; roundUpToKg: number }): Pick<ServiceEstimate, 'chargeableWeightKg' | 'volumetricWeightKg' | 'volumetricDivisor' | 'weightStepKg'> {
  return {
    chargeableWeightKg: chargeableWeightKg(input.actualWeightKg, input.dimensionsCm, rule),
    volumetricWeightKg: input.dimensionsCm ? volumetricWeightKg(input.dimensionsCm, rule.divisor) : undefined,
    volumetricDivisor: rule.divisor,
    weightStepKg: rule.roundUpToKg,
  };
}

function estimateService(type: ShippingServiceType, input: ShipmentEstimateInput, ctx: EstimateContext): ServiceEstimate {
  const country = input.destinationCountry.toUpperCase();
  // A provider switched off in Admin → Configuration → Carriers is not used, including its built-in rate card.
  // With no carrier list in the context (tests, tools) nothing is switched off.
  const switchedOn = (code: string) => !ctx.carriers || ctx.carriers.some((c) => c.code === code && c.enabled !== false);
  const datasets = (ctx.datasets ?? RATE_DATASETS).filter((d) => d.serviceType === type && switchedOn(d.carrierCode) && isDatasetUsable(d, ctx.stage, ctx.today));
  // Order of preference: verified rates → RootsLocker's own configured rate cards (cheapest
  // covering service) → public tariff benchmarks. Real supplier rates beat a public reference.
  const verified = datasets.filter((d) => d.kind === 'VERIFIED_RATE');
  const benchmarks = datasets.filter((d) => d.kind === 'PUBLIC_BENCHMARK');
  let notCovered: ServiceEstimate | undefined;

  const fromDataset = (d: RateDataset): ServiceEstimate | undefined => {
    const lane = d.rates[country as keyof RateDataset['rates']];
    if (!lane) return undefined;
    const cw = chargeableWeightKg(input.actualWeightKg, input.dimensionsCm, d.volumetric);
    const volKg = input.dimensionsCm ? volumetricWeightKg(input.dimensionsCm, d.volumetric.divisor) : undefined;
    const amount = lane.byWeightKg[cw];
    const weights = { chargeableWeightKg: cw, volumetricWeightKg: volKg, volumetricDivisor: d.volumetric.divisor, weightStepKg: d.volumetric.roundUpToKg };
    const common = {
      ...weights,
      ...(d.fuelIncluded ? { fuelIncluded: true, included: ['carrierBaseRate', 'fuelIncluded', 'handlingFee'] } : {}),
      chargeableWeightConfirmed: d.kind === 'VERIFIED_RATE' && d.volumetric.verified,
      ...(d.transit ? { transit: d.transit } : {}),
      carrierName: d.carrierName,
      carrierCode: d.carrierCode,
      ...(d.displayName ? { displayName: d.displayName } : {}),
      ...(d.excludes.length ? { excludedText: d.excludes } : {}),
      serviceName: d.serviceName,
      rateSource: { title: d.source.title, url: d.source.url },
      lastUpdated: d.lastUpdated,
      validUntil: d.validUntil,
    };
    if (amount === undefined) {
      // No row for this exact step. With published rows either side, show the range between them.
      const steps = Object.keys(lane.byWeightKg).map(Number).sort((a, b) => a - b);
      const lo = [...steps].reverse().find((w) => w < cw);
      const hi = steps.find((w) => w > cw);
      if (lo === undefined || hi === undefined) {
        notCovered ??= quoteRequired(type, 'WEIGHT_NOT_COVERED', { ...weights, carrierName: d.carrierName, carrierCode: d.carrierCode, serviceName: d.serviceName, ...(d.displayName ? { displayName: d.displayName } : {}) });
        return undefined;
      }
      const loAmount = lane.byWeightKg[lo]!;
      const hiAmount = lane.byWeightKg[hi]!;
      return priced(type, 'estimated_range', Math.min(loAmount, hiAmount), ctx, { ...common, chargeableWeightConfirmed: false, rangeFromKg: lo, rangeToKg: hi }, { maxCarrierAmountInr: Math.max(loAmount, hiAmount), fuel: d.fuelSurcharge });
    }
    return priced(type, d.kind === 'VERIFIED_RATE' ? 'verified_quote' : 'published_tariff_benchmark', amount, ctx, common, { fuel: d.fuelSurcharge });
  };

  for (const d of verified) {
    const r = fromDataset(d);
    if (r) return r;
  }

  // Admin-entered carrier / vendor rate cards: the cheapest service that covers the parcel.
  let best: ServiceEstimate | undefined;
  for (const c of ctx.carriers ?? []) {
    if (carrierServiceType(c) !== type || !isCarrierUsable(c, ctx.today)) continue;
    const zone = c.rateCard.find((z) => z.countries.includes(country));
    if (!zone) continue;
    const cw = chargeableWeightKg(input.actualWeightKg, input.dimensionsCm, carrierWeightRule(c));
    const amount = zoneRateInr(zone, cw);
    if (amount === undefined) {
      notCovered ??= quoteRequired(type, 'WEIGHT_NOT_COVERED', {
        chargeableWeightKg: cw,
        volumetricWeightKg: input.dimensionsCm ? volumetricWeightKg(input.dimensionsCm, c.volumetricDivisor) : undefined,
        volumetricDivisor: c.volumetricDivisor,
        weightStepKg: c.weightStepKg ?? 0.5,
        carrierName: c.name,
        carrierCode: c.code,
        serviceName: c.serviceLevels[0]?.name,
      });
      continue;
    }
    if (best && best.carrierAmountInr! <= amount) continue;
    const est = priced(type, 'configured_estimate', amount, ctx, {
      chargeableWeightKg: cw,
      volumetricWeightKg: input.dimensionsCm ? volumetricWeightKg(input.dimensionsCm, c.volumetricDivisor) : undefined,
      volumetricDivisor: c.volumetricDivisor,
      weightStepKg: c.weightStepKg ?? 0.5,
      carrierName: c.name,
      carrierCode: c.code,
      serviceName: c.serviceLevels[0]?.name,
      rateSource: { title: 'RootsLocker rate card' },
      validUntil: c.validUntil,
    });
    if (c.dutiesIncluded) {
      est.dutiesIncluded = true;
      est.included = [...est.included, 'destinationDuties'];
      est.excluded = est.excluded.map((k) => (k === 'dutiesTaxes' ? 'gstOnly' : k));
    }
    if (c.extraCharges?.length) est.extraCharges = c.extraCharges;
    best = est;
  }
  if (best) return best;

  for (const d of benchmarks) {
    const r = fromDataset(d);
    if (r) return r;
  }

  return notCovered ?? quoteRequired(type, datasets.length ? 'DESTINATION_NOT_COVERED' : 'NO_RATE_DATA', billingWeights(input, DEFAULT_WEIGHT_RULE));
}

/**
 * The lowest exact carrier charge for a service to one destination, across every 0.5 kg step up to
 * `maxKg`, or undefined when no weight band has a price. Ranges between two rows are not "from" prices.
 */
export function fromPrice(service: ShippingServiceType, destinationCountry: string, ctx: EstimateContext, maxKg = 30): { carrierAmountInr: number; weightKg: number; carrierCode?: string } | undefined {
  let best: { carrierAmountInr: number; weightKg: number; carrierCode?: string } | undefined;
  for (let kg = 0.5; kg <= maxKg + 1e-9; kg += 0.5) {
    const s = estimateService(service, { destinationCountry, actualWeightKg: kg, contents: 'GENERAL', service }, ctx);
    if (s.estimateType === 'quote_required' || s.estimateType === 'estimated_range' || s.carrierAmountInr === undefined) continue;
    if (!best || s.carrierAmountInr < best.carrierAmountInr) best = { carrierAmountInr: s.carrierAmountInr, weightKg: s.chargeableWeightKg ?? kg, carrierCode: s.carrierCode }; // the billed weight, e.g. 4.5 kg is billed as 5
  }
  return best;
}

/**
 * Whether any provider that is switched on can price this kind of service (a built-in rate card or an admin
 * rate card). Used to leave out a service nobody offers, so the customer is not shown an empty "Express" card.
 */
function serviceOffered(type: ShippingServiceType, ctx: EstimateContext): boolean {
  if (!ctx.carriers) return true; // no provider list: nothing is switched off
  const live = (code: string) => ctx.carriers!.some((c) => c.code === code && c.enabled !== false);
  const builtIn = (ctx.datasets ?? RATE_DATASETS).some((d) => d.serviceType === type && live(d.carrierCode));
  const configured = ctx.carriers.some((c) => c.enabled !== false && carrierServiceType(c) === type);
  return builtIn || configured;
}

export function estimateShipment(input: ShipmentEstimateInput, ctx: EstimateContext): ShipmentEstimateResult {
  // Compare shows only the services that are on offer; if none is, keep both so the page can still ask for a quote.
  const offered = SHIPPING_SERVICE_TYPES.filter((t) => serviceOffered(t, ctx));
  const types = input.service === 'COMPARE' ? (offered.length ? [...offered] : [...SHIPPING_SERVICE_TYPES]) : [input.service];
  const reviewReasons: string[] = [];
  if (CONTENTS_REQUIRING_REVIEW.has(input.contents)) reviewReasons.push(`contents.${input.contents}`);
  if (input.contents === 'BOOKS_DOCUMENTS') reviewReasons.push('contents.BOOKS_DOCUMENTS');
  if (!input.dimensionsCm) reviewReasons.push('dimensionsMissing');
  const d = input.dimensionsCm;
  const services = types.map((t) => estimateService(t, input, ctx));
  // Show the billing arithmetic of the first service that has carrier rules; else the usual 5000 / 0.5 kg.
  const basis = services.find((s) => s.volumetricDivisor !== undefined && s.weightStepKg !== undefined);
  const w = basis ?? { ...billingWeights(input, DEFAULT_WEIGHT_RULE) };
  return {
    billing: { actualKg: input.actualWeightKg, volumetricKg: w.volumetricWeightKg, divisor: w.volumetricDivisor ?? DEFAULT_WEIGHT_RULE.divisor, stepKg: w.weightStepKg ?? DEFAULT_WEIGHT_RULE.roundUpToKg, chargeableKg: w.chargeableWeightKg ?? chargeableWeightKg(input.actualWeightKg, d, DEFAULT_WEIGHT_RULE) },
    actualWeightKg: input.actualWeightKg,
    volumeCm3: d ? Math.round(d.lengthCm * d.widthCm * d.heightCm) : undefined,
    services,
    reviewReasons,
  };
}

// ---------------------------------------------------------------------------
// All-in total: shipping + the RootsLocker service fee for the way the customer buys
// ---------------------------------------------------------------------------

export const CALCULATOR_SERVICES = ['OWN_PURCHASES', 'PERSONAL_SHOPPER'] as const;
export type CalculatorServiceMode = (typeof CALCULATOR_SERVICES)[number];

export interface ServiceFeeRules {
  /** Forwarding & consolidation fee per outbound shipment (INR paise): the platform default. */
  forwardingFeeInr: number;
  /** Per-carrier forwarding & consolidation fee (INR paise) by carrier code; a carrier not listed uses `forwardingFeeInr`. */
  forwardingFeeByCarrier?: Record<string, number>;
  /** Personal Shopper fee: % of product value, with a minimum (INR paise). */
  personalShoppingFeePct: number;
  minimumServiceFeeInr: number;
  /**
   * GST (%) charged on the parts switched on in `gstOn`. Shown as CGST + SGST, half each. 0 or absent = no GST line.
   */
  feeGstPct?: number;
  /**
   * Which parts GST is charged on (Admin → GST). Service charges = our handling fee and the service and forwarding
   * fees; carrier charges = the carrier's charge incl. fuel. Absent = both (the behaviour before the switches).
   */
  gstOn?: { serviceCharges: boolean; carrierCharges: boolean };
}

export interface AllInTotal {
  mode: CalculatorServiceMode;
  /** The service fee line (INR paise). Undefined when Personal Shopper is chosen but no product value was given. */
  serviceFeeInr?: number;
  /**
   * Personal Shopper only: the forwarding & consolidation fee, charged per outbound shipment on top of the
   * shopper fee because bought items are received into the customer's locker (Personal Shopping Terms).
   */
  forwardingFeeInr?: number;
  /** GST on the parts it applies to (see ServiceFeeRules.gstOn), INR paise. Absent when no GST rate is set or nothing is taxed. */
  gstInr?: number;
  /** Ranges only: GST at the upper bound. */
  gstMaxInr?: number;
  /** The GST rate used (%), split equally into CGST and SGST. */
  gstPct?: number;
  /** What the GST was charged on: our fees and the shipping charge, our fees and handling only, or the carrier's charge only. */
  gstScope?: 'all' | 'serviceOnly' | 'carrierOnly';
  /** Shipping charge + service fee (+ forwarding fee for Personal Shopper) + GST. Undefined when the shipping part has no price or the fee is unknown. */
  totalInr?: number;
  /** Ranges only: the upper bound. */
  totalMaxInr?: number;
}

/** GST on an amount, rounded to whole rupees. CGST and SGST are each half of it. */
export function feeGstInr(feesInr: number, pct: number | undefined): number {
  if (!pct || !(pct > 0) || !(feesInr > 0)) return 0;
  return wholeRupees((feesInr * pct) / 100);
}

/** Service fee for the chosen mode. Personal Shopper = max(value × pct, minimum); needs a product value. */
export function serviceFeeInr(mode: CalculatorServiceMode, rules: ServiceFeeRules, productValueInr?: number): number | undefined {
  if (mode === 'OWN_PURCHASES') return wholeRupees(rules.forwardingFeeInr);
  if (productValueInr === undefined || !(productValueInr >= 0)) return undefined;
  return wholeRupees(Math.max(Math.round((productValueInr * rules.personalShoppingFeePct) / 100), rules.minimumServiceFeeInr));
}

/**
 * "Estimated all-in total" = shipping charge (carrier + handling + fuel) + service fee + GST.
 * Personal Shopper orders also pay the forwarding & consolidation fee when they are shipped, so it is added for
 * that mode too. GST is charged on the parts the admin switched on (`rules.gstOn`): our fees and handling
 * (service charges) and/or the carrier's charge incl. fuel (carrier charges). Absent = both.
 */
export function allInTotal(
  estimate: Pick<ServiceEstimate, 'estimateType' | 'totalBeforeTaxesInr' | 'totalBeforeTaxesMaxInr' | 'handlingFeeInr' | 'handlingFeeMaxInr'> & { carrierCode?: string },
  mode: CalculatorServiceMode,
  allRules: ServiceFeeRules,
  productValueInr?: number,
): AllInTotal {
  // The forwarding & consolidation fee is per carrier: use this estimate's carrier's fee when it has one.
  const own = estimate.carrierCode ? allRules.forwardingFeeByCarrier?.[estimate.carrierCode] : undefined;
  const rules: ServiceFeeRules = own !== undefined ? { ...allRules, forwardingFeeInr: own } : allRules;
  const fee = serviceFeeInr(mode, rules, productValueInr);
  const forwardingFeeInr = mode === 'PERSONAL_SHOPPER' ? wholeRupees(rules.forwardingFeeInr) : undefined;
  const extra = fee === undefined ? undefined : fee + (forwardingFeeInr ?? 0);
  if (estimate.estimateType === 'quote_required' || estimate.totalBeforeTaxesInr === undefined || extra === undefined) return { mode, serviceFeeInr: fee, forwardingFeeInr };
  const on = rules.gstOn ?? { serviceCharges: true, carrierCharges: true };
  const gstPct = rules.feeGstPct && rules.feeGstPct > 0 && (on.serviceCharges || on.carrierCharges) ? rules.feeGstPct : undefined;
  // The shipping charge is carrier (incl. fuel) + our handling fee; GST is worked out on the parts switched on.
  const taxable = (shipping: number, handling: number) => (on.carrierCharges ? shipping - handling : 0) + (on.serviceCharges ? handling + extra : 0);
  const handling = estimate.handlingFeeInr ?? 0;
  const gstInr = feeGstInr(taxable(estimate.totalBeforeTaxesInr, handling), gstPct);
  const gstMaxInr = estimate.totalBeforeTaxesMaxInr !== undefined ? feeGstInr(taxable(estimate.totalBeforeTaxesMaxInr, estimate.handlingFeeMaxInr ?? handling), gstPct) : undefined;
  return {
    mode,
    serviceFeeInr: fee,
    forwardingFeeInr,
    ...(gstPct ? { gstPct, gstScope: gstShippingScope(on) as 'all' | 'serviceOnly' | 'carrierOnly', gstInr, ...(gstMaxInr !== undefined ? { gstMaxInr } : {}) } : {}),
    totalInr: estimate.totalBeforeTaxesInr + extra + gstInr,
    totalMaxInr: estimate.totalBeforeTaxesMaxInr !== undefined ? estimate.totalBeforeTaxesMaxInr + extra + (gstMaxInr ?? 0) : undefined,
  };
}

/** Customer-facing name of an estimate's offer: the rate card's display name, else "carrier · service". */
export function estimateLabel(s: Pick<ServiceEstimate, 'displayName' | 'carrierName' | 'serviceName'>, separator = ' · '): string {
  return s.displayName ?? [s.carrierName, s.serviceName].filter(Boolean).join(separator);
}
