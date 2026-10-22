import type { CarrierConfig, RateCardZone } from './config';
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
 * It NEVER invents a price: no interpolation between weight rows, no fallback numbers.
 */

export const ESTIMATE_TYPES = ['verified_quote', 'published_tariff_benchmark', 'configured_estimate', 'quote_required'] as const;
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
  serviceName?: string;
  /** Carrier shipping cost (INR paise) — the carrier's charge, not ours. */
  carrierAmountInr?: number;
  /** ROOTSLOCKER handling fee (INR paise), shown separately from the carrier charge. */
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

export interface ShipmentEstimateResult {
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

const BASE_EXCLUDED = ['dutiesTaxes', 'domesticDelivery', 'insurance', 'consolidation', 'packaging'];

function priced(
  serviceType: ShippingServiceType,
  estimateType: Exclude<EstimateType, 'quote_required'>,
  carrierAmountInr: number,
  ctx: EstimateContext,
  extra: Partial<ServiceEstimate>,
): ServiceEstimate {
  const handlingFeeInr = shippingHandlingFee(carrierAmountInr, ctx.handlingFee);
  return {
    serviceType,
    estimateType,
    currency: 'INR',
    carrierAmountInr,
    handlingFeeInr,
    totalBeforeTaxesInr: carrierAmountInr + handlingFeeInr,
    illustrative: estimateType !== 'verified_quote',
    chargeableWeightConfirmed: false,
    included: ['carrierBaseRate', 'handlingFee'],
    excluded: estimateType === 'published_tariff_benchmark' ? ['carrierSurcharges', 'remoteArea', ...BASE_EXCLUDED] : BASE_EXCLUDED,
    transit: TRANSIT_ESTIMATES[serviceType],
    ...extra,
  };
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

function estimateService(type: ShippingServiceType, input: ShipmentEstimateInput, ctx: EstimateContext): ServiceEstimate {
  const country = input.destinationCountry.toUpperCase();
  const datasets = (ctx.datasets ?? RATE_DATASETS).filter((d) => d.serviceType === type && isDatasetUsable(d, ctx.stage, ctx.today));
  // Order of preference: verified rates → ROOTSLOCKER's own configured rate cards (cheapest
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
    const weights = { chargeableWeightKg: cw, volumetricWeightKg: volKg, volumetricDivisor: d.volumetric.divisor };
    if (amount === undefined) {
      notCovered ??= quoteRequired(type, 'WEIGHT_NOT_COVERED', { ...weights, carrierName: d.carrierName, serviceName: d.serviceName });
      return undefined;
    }
    return priced(type, d.kind === 'VERIFIED_RATE' ? 'verified_quote' : 'published_tariff_benchmark', amount, ctx, {
      ...weights,
      chargeableWeightConfirmed: d.kind === 'VERIFIED_RATE' && d.volumetric.verified,
      carrierName: d.carrierName,
      serviceName: d.serviceName,
      rateSource: { title: d.source.title, url: d.source.url },
      lastUpdated: d.lastUpdated,
      validUntil: d.validUntil,
    });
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
      notCovered ??= quoteRequired(type, 'WEIGHT_NOT_COVERED', { chargeableWeightKg: cw, carrierName: c.name });
      continue;
    }
    if (best && best.carrierAmountInr! <= amount) continue;
    const est = priced(type, 'configured_estimate', amount, ctx, {
      chargeableWeightKg: cw,
      volumetricWeightKg: input.dimensionsCm ? volumetricWeightKg(input.dimensionsCm, c.volumetricDivisor) : undefined,
      volumetricDivisor: c.volumetricDivisor,
      carrierName: c.name,
      serviceName: c.serviceLevels[0]?.name,
      rateSource: { title: 'ROOTSLOCKER rate card' },
      validUntil: c.validUntil,
      // The rate card's own transit window is more specific than the generic planning range.
      transit: { min: zone.estimatedDays.min, max: zone.estimatedDays.max, unit: 'businessDays', mayBeLonger: false },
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

  return notCovered ?? quoteRequired(type, datasets.length ? 'DESTINATION_NOT_COVERED' : 'NO_RATE_DATA');
}

export function estimateShipment(input: ShipmentEstimateInput, ctx: EstimateContext): ShipmentEstimateResult {
  const types = input.service === 'COMPARE' ? [...SHIPPING_SERVICE_TYPES] : [input.service];
  const reviewReasons: string[] = [];
  if (CONTENTS_REQUIRING_REVIEW.has(input.contents)) reviewReasons.push(`contents.${input.contents}`);
  if (input.contents === 'BOOKS_DOCUMENTS') reviewReasons.push('contents.BOOKS_DOCUMENTS');
  if (!input.dimensionsCm) reviewReasons.push('dimensionsMissing');
  const d = input.dimensionsCm;
  return {
    actualWeightKg: input.actualWeightKg,
    volumeCm3: d ? Math.round(d.lengthCm * d.widthCm * d.heightCm) : undefined,
    services: types.map((t) => estimateService(t, input, ctx)),
    reviewReasons,
  };
}
