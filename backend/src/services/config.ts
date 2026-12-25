import { z } from 'zod';
import { CURRENCIES, DEFAULT_CONFIG, OPTIONAL_SERVICE_KEYS, SERVICE_AVAILABILITY, SERVICE_KEYS, NOTIFICATION_EVENTS, RESTRICTION_FLAGS, type PlatformConfig, GST_STATES, gstApplyTo, gstReady, isValidGstin, OFFER_LINE_CODES, CHARGE_KINDS, PLACE_RULES, withoutRetiredKinds, WELCOME_AUDIENCES, DUTY_CATEGORY_IDS } from '@rootslocker/shared';
import { badRequest } from '../lib/errors';
import { logger } from '../lib/logger';
import { parse, text } from '../lib/validation';
import { audit } from './audit';
import { retryPendingInvoices } from './invoices';
import type { AdminActor, Deps } from './context';

const inr = z.number().int().nonnegative().max(1e10);

const positiveInr = inr.pipe(z.number().positive('Prices must be greater than zero'));
const stepSchema = z
  .object({
    upToKg: z.number().positive().max(300),
    fromKg: z.number().nonnegative().max(300).optional(),
    amountInr: positiveInr.optional(),
    ratePerKgInr: positiveInr.optional(),
  })
  .superRefine((st, ctx) => {
    if ((st.amountInr === undefined) === (st.ratePerKgInr === undefined)) {
      ctx.addIssue({ code: 'custom', path: ['amountInr'], message: 'Each step needs either amountInr or ratePerKgInr (not both)' });
    }
    if (st.fromKg !== undefined && st.fromKg > st.upToKg) ctx.addIssue({ code: 'custom', path: ['fromKg'], message: 'fromKg must not exceed upToKg' });
  });

/** A zone is priced by weight steps OR by base + per kg — never neither, and never at ₹0. */
const zoneSchema = z
  .object({
    zone: text(40),
    countries: z.array(z.string().length(2).toUpperCase()).min(1),
    steps: z.array(stepSchema).min(1).max(300).optional(),
    baseInr: inr.optional(),
    perKgInr: inr.optional(),
    estimatedDays: z.object({ min: z.number().int().min(0), max: z.number().int().min(0) }),
  })
  .superRefine((z0, ctx) => {
    if (z0.estimatedDays.max < z0.estimatedDays.min) ctx.addIssue({ code: 'custom', path: ['estimatedDays'], message: 'max must be at least min' });
    if (z0.steps) {
      for (let i = 1; i < z0.steps.length; i++) {
        if (z0.steps[i]!.upToKg <= z0.steps[i - 1]!.upToKg) {
          ctx.addIssue({ code: 'custom', path: ['steps', i, 'upToKg'], message: 'Weight steps must be in increasing order without duplicates' });
        }
      }
      return;
    }
    if (z0.baseInr === undefined || z0.perKgInr === undefined) {
      ctx.addIssue({ code: 'custom', path: ['steps'], message: 'Give either weight steps or both baseInr and perKgInr' });
    } else if (z0.baseInr + z0.perKgInr <= 0) {
      ctx.addIssue({ code: 'custom', path: ['baseInr'], message: 'A zone cannot be priced at ₹0 — enter real rates or remove the zone' });
    }
  });

const carrierSchema = z.object({
  code: z.string().regex(/^[A-Z0-9_]{2,20}$/),
  name: text(60).pipe(z.string().min(1)),
  enabled: z.boolean(),
  shippingHandlingFeePct: z.number().min(0).max(100).optional(),
  serviceLevels: z.array(z.object({ code: z.string().regex(/^[A-Z0-9_]{1,20}$/), name: text(60) })).min(1).max(10),
  rateCard: z.array(zoneSchema).max(50),
  weightStepKg: z.number().positive().max(5).optional(),
  serviceType: z.enum(['ECONOMY', 'EXPRESS']).optional(),
  vendor: text(80).optional(),
  dutiesIncluded: z.boolean().optional(),
  validUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').optional(),
  extraCharges: z.array(text(160).pipe(z.string().min(1))).max(10).optional(),
  volumetricDivisor: z.number().int().min(1000).max(10000),
});

/** Customs duty estimates: one row per destination (money in the destination currency, major units). */
const amountLocal = z.number().min(0).max(1e9);
const pct = z.number().min(0).max(500);
const dutyRuleSchema = z.strictObject({
  country: z.string().trim().toUpperCase().length(2),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Use a 3-letter currency code'),
  inrPerUnit: z.number().positive().max(100_000),
  dutyFreeUpTo: amountLocal,
  taxFreeUpTo: amountLocal,
  giftAllowance: amountLocal.optional(),
  lowValueDutyPerLine: amountLocal.optional(),
  taxPct: pct,
  foodTaxPct: pct.optional(),
  valueBasis: z.enum(['GOODS', 'GOODS_AND_SHIPPING']),
  taxableValuePct: z.number().min(1).max(100).optional(),
  dutyPct: z.partialRecord(z.enum(DUTY_CATEGORY_IDS), pct),
  extraDutyPct: pct.optional(),
  waiveIfTotalBelow: amountLocal.optional(),
  clearanceFee: amountLocal.optional(),
  confidence: z.enum(['GOOD', 'FAIR', 'LOW']),
  lastChecked: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'),
  sourceUrl: z.string().trim().url().max(400).optional(),
  note: text(600).optional(),
});
const customsDutySchema = z.strictObject({
  enabled: z.boolean(),
  showOnQuotations: z.boolean(),
  rules: z.array(dutyRuleSchema).max(100).refine((l) => new Set(l.map((r) => r.country)).size === l.length, 'One row per country'),
});

const courierSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_]{2,30}$/, 'Use 2-30 capital letters, digits or underscores'),
  name: text(60).pipe(z.string().min(1)),
  enabled: z.boolean(),
  trackingUrl: z
    .string()
    .trim()
    .max(300)
    .refine((u) => u === '' || (/^https:\/\//.test(u) && u.includes('{{tracking}}')), 'Use an https:// link that contains {{tracking}}')
    .optional(),
});

const rewardsSchema = z.object({
  enabled: z.boolean(),
  inrPerCredit: z.number().int().min(1).max(1000),
  eligibleLineCodes: z.array(z.enum(OFFER_LINE_CODES)).min(1).max(OFFER_LINE_CODES.length),
  minRedeemInr: z.number().int().min(0).max(10_000_000),
  maxRedeemPct: z.number().min(1).max(100),
  expiryDays: z.number().int().min(30).max(1825),
  expiryReminderDays: z.number().int().min(1).max(90),
  adjustLimitInr: z.number().int().min(0).max(100_000_000),
  monthlyIssueAlertInr: z.number().int().min(0).max(1_000_000_000),
});

const referralsSchema = z.object({
  enabled: z.boolean(),
  refereeDiscountInr: z.number().int().min(0).max(10_000_000),
  referrerCreditInr: z.number().int().min(0).max(10_000_000),
  minQualifyingInr: z.number().int().min(0).max(100_000_000),
  maxPerYear: z.number().int().min(1).max(1000),
  linkDays: z.number().int().min(1).max(365),
});

const welcomeOfferSchema = z.object({
  enabled: z.boolean(),
  benefit: z.discriminatedUnion('type', [
    z.object({ type: z.literal('PERCENT'), percent: z.number().min(1).max(100), maxDiscountInr: z.number().int().min(0).max(10_000_000).optional() }),
    z.object({ type: z.literal('FIXED'), amountInr: z.number().int().min(100).max(10_000_000) }),
  ]),
  eligibleLineCodes: z.array(z.enum(OFFER_LINE_CODES)).min(1, 'Choose at least one charge'),
  validDays: z.number().int().min(1).max(365),
  nudgeDays: z
    .array(z.number().int().min(0).max(90))
    .min(1, 'Add at least one reminder day')
    .max(5)
    .refine((d) => new Set(d).size === d.length, 'Reminder days must be different'),
  audience: z.enum(WELCOME_AUDIENCES),
});

const offerDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected a date').refine((v) => { const d = new Date(`${v}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v); }, 'Expected a date');

const newYearOfferSchema = z
  .object({
    enabled: z.boolean(),
    startsOn: offerDay,
    endsOn: offerDay,
    serviceFeePercent: z.number().int().min(1).max(100),
    handlingPercent: z.number().int().min(1).max(100),
  })
  .refine((o) => o.endsOn >= o.startsOn, { message: 'The last day must not be before the first day', path: ['endsOn'] });

/** Saved settings may still name a merged kind (e.g. DELAYED_COLLECTION): drop it instead of refusing the save. */
const retiredKindsDropped = <S extends z.ZodType>(schema: S) =>
  z.preprocess((v) => (v && typeof v === 'object' && !Array.isArray(v) ? withoutRetiredKinds(v as Record<string, unknown>) : v), schema);

const gstSchema = z
  .object({
    gstin: z.string().trim().toUpperCase().refine((g) => g === '' || isValidGstin(g), 'Not a valid GSTIN (15 characters, with its check digit)'),
    stateCode: z.string().trim().refine((s) => s === '' || GST_STATES.some((x) => x.code === s), 'Use the two-digit GST state code, e.g. 32 for Kerala'),
    invoicePrefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,3}$/, 'Use 1-3 letters or digits (invoice numbers are limited to 16 characters)'),
    defaultRatePct: z.number().min(0).max(40),
    rateByCode: z.partialRecord(z.enum(['PRODUCT', 'SERVICE_FEE', 'DOMESTIC_SHIPPING', 'LOCAL_PICKUP', 'HANDLING', 'PACKAGING', 'STORAGE', 'INTERNATIONAL_SHIPPING', 'OTHER', 'DISCOUNT', 'PRICE_ADJUSTMENT']), z.number().min(0).max(40)),
    sacByCode: z.partialRecord(z.enum(['DEFAULT', 'PRODUCT', 'SERVICE_FEE', 'DOMESTIC_SHIPPING', 'LOCAL_PICKUP', 'HANDLING', 'PACKAGING', 'STORAGE', 'INTERNATIONAL_SHIPPING', 'OTHER', 'DISCOUNT', 'PRICE_ADJUSTMENT']), z.string().trim().regex(/^\d{4,8}$/, 'A SAC or HSN code has 4 to 8 digits')),
    sacByKind: retiredKindsDropped(z.partialRecord(z.enum(CHARGE_KINDS), z.string().trim().regex(/^\d{4,8}$/, 'A SAC or HSN code has 4 to 8 digits'))).optional(),
    exportZeroRated: z.boolean(),
    lutNumber: text(60).optional(),
    invoiceNotes: text(600).optional(),
    applyTo: z.object({ serviceCharges: z.boolean(), carrierCharges: z.boolean(), domesticShipping: z.boolean(), productPrice: z.boolean() }).optional(),
    // Place of supply per kind of charge (pending CA treatments live here, not in code).
    placeRules: z.object({ abroad: retiredKindsDropped(z.partialRecord(z.enum(CHARGE_KINDS), z.enum(PLACE_RULES))).optional(), india: retiredKindsDropped(z.partialRecord(z.enum(CHARGE_KINDS), z.enum(PLACE_RULES))).optional() }).strict().optional(),
  })
  .refine((g) => g.gstin === '' || g.stateCode === '' || g.gstin.slice(0, 2) === g.stateCode, { message: 'The first two digits of the GSTIN must match the state code', path: ['stateCode'] });

export const configUpdateInput = z
  .object({
    expectedVersion: z.number().int().min(0),
    personalShoppingFeePct: z.number().min(0).max(100),
    personalShopperPriceTolerancePct: z.number().min(0).max(50),
    minimumServiceFeeInr: inr,
    handlingFeeInr: inr,
    packagingFeeInr: inr,
    repackFeeInr: inr,
    fragileProtectionPerItemInr: inr,
    repackEffects: z.object({
      removeBoxesWeightPct: z
        .object({ minPct: z.number().min(-60).max(0), maxPct: z.number().min(-60).max(0) })
        .refine((r) => r.minPct <= r.maxPct, 'The larger saving (minimum) must not be above the smaller one'),
      fragileWeightGramsPerItem: z.number().int().min(0).max(5000),
      giftWeightGrams: z.number().int().min(0).max(5000),
    }),
    conciergeFeeFromInr: inr,
    giftPackagingFromInr: inr,
    localPickupFeeInr: inr,
    shippingHandlingFeePct: z.number().min(0).max(100),
    shippingHandlingFeeMinInr: inr,
    serviceAvailability: z.partialRecord(z.enum([...SERVICE_KEYS, ...OPTIONAL_SERVICE_KEYS]), z.enum(SERVICE_AVAILABILITY)),
    storagePolicyConfirmed: z.boolean(),
    enquiryAlertEmails: z.array(z.string().trim().toLowerCase().email().max(200)).max(10),
    enquiryAcknowledgements: z.boolean(),
    shipCheck: z.object({
      whatsappNumber: z.string().trim().regex(/^\d{8,15}$/, 'Digits only, with country code (e.g. 917994972262)'),
      dailyClassificationLimit: z.number().int().min(0).max(100_000),
      storeDomains: z
        .array(z.string().trim().toLowerCase().regex(/^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/, 'Enter a domain such as amazon.in'))
        .max(60),
    }),
    freeStorageDays: z.number().int().min(0).max(365),
    storageFeePerDayInr: inr,
    storageReminderDaysBefore: z.number().int().min(0).max(60),
    minimumShipmentValueInr: inr,
    quotationValidityDays: z.number().int().min(1).max(60),
    offerHoldHours: z.number().int().min(1).max(720),
    giftLocalDeliveryFeeInr: inr,
    giftMinLeadDays: z.number().int().min(0).max(60),
    giftLocalDeliveryDays: z.object({ min: z.number().int().min(0), max: z.number().int().min(0) }),
    giftMessageMaxLength: z.number().int().min(50).max(1000),
    supportedCurrencies: z.array(z.enum(CURRENCIES)).min(1),
    exchangeRates: z.partialRecord(z.enum(CURRENCIES), z.number().positive().max(100_000)),
    fxAutoUpdate: z.object({
      enabled: z.boolean(),
      marginPct: z.number().min(0).max(20),
      maxDailyChangePct: z.number().min(0.5).max(50),
    }),
    carriers: z.array(carrierSchema).max(20),
    customsDuty: customsDutySchema,
    couriers: z
      .array(courierSchema)
      .min(1, 'Keep at least one courier')
      .max(60)
      .refine((l) => new Set(l.map((c) => c.code)).size === l.length, 'Courier codes must be unique')
      .refine((l) => new Set(l.map((c) => c.name.toLowerCase())).size === l.length, 'Courier names must be unique'),
    gst: gstSchema,
    rewards: rewardsSchema,
    referrals: referralsSchema,
    welcomeOffer: welcomeOfferSchema,
    newYearOffer: newYearOfferSchema,
    countryRestrictions: z.record(z.string().length(2), z.array(z.enum(RESTRICTION_FLAGS))),
    notificationTemplates: z.partialRecord(z.enum(NOTIFICATION_EVENTS), z.object({ subject: text(200), body: text(2000) })),
    business: z.object({
      legalName: text(200),
      registeredAddress: text(400),
      supportEmail: z.string().email().max(200),
      grievanceOfficerName: text(120),
      grievanceOfficerEmail: z.string().email().max(200),
      jurisdiction: text(120),
    }),
    warehouse: z.object({
      id: text(20),
      name: text(120),
      line1: text(200),
      line2: text(200).optional(),
      city: text(100),
      state: text(100),
      pin: z.string().regex(/^\d{6}$/),
      country: text(60),
      phone: text(30),
    }),
  })
  .partial()
  .required({ expectedVersion: true });

export async function getConfig(deps: Deps) {
  const [config, providers] = await Promise.all([deps.repos.config.get(), deps.payments.status()]);
  return {
    ...config,
    paymentProviders: providers,
    warnings: [
      ...(providers.some((p) => p.isDefault && !p.ready) ? ['PAYMENT_PROVIDER_NOT_CONFIGURED'] : []),
      ...(config.warehouse.line1 === 'ADDRESS TO BE CONFIGURED' ? ['WAREHOUSE_ADDRESS_NOT_CONFIGURED'] : []),
      ...(config.business.registeredAddress === DEFAULT_CONFIG.business.registeredAddress || config.business.jurisdiction === DEFAULT_CONFIG.business.jurisdiction ? ['BUSINESS_DETAILS_NOT_CONFIGURED'] : []),
      ...(config.enquiryAlertEmails.length ? [] : ['NO_ENQUIRY_ALERT_RECIPIENTS']),
      ...(config.carriers.every((c) => !c.rateCard.length) ? ['NO_CARRIER_RATE_CARDS'] : []),
      ...(gstReady(config.gst) ? [] : ['GST_NOT_CONFIGURED']),
      ...(Object.keys(config.exchangeRates).length ? [] : ['NO_EXCHANGE_RATES']),
    ],
  };
}

/** Configuration changes are versioned (optimistic lock) and fully audited. */
export async function updateConfig(deps: Deps, input: unknown, actor: AdminActor) {
  const data = parse(configUpdateInput, input);
  const current = await deps.repos.config.get();
  if (current.version !== data.expectedVersion) throw badRequest('Configuration was changed by someone else. Reload and retry.');
  const { expectedVersion: _v, ...changes } = data;
  const ratesEdited = changes.exchangeRates !== undefined && JSON.stringify(changes.exchangeRates) !== JSON.stringify(current.exchangeRates);
  const next: PlatformConfig = {
    ...current,
    ...(changes as Partial<PlatformConfig>),
    ...(ratesEdited ? { exchangeRatesUpdatedAt: deps.clock.now().toISOString(), exchangeRatesSource: `Manual edit by ${actor.email ?? actor.id}` } : {}),
    version: current.version + 1,
    updatedAt: deps.clock.now().toISOString(),
    updatedBy: actor.id,
  };
  await deps.repos.config.save(next, current.version);
  await audit(deps, actor, 'config.updated', { type: 'CONFIG', id: 'CURRENT' }, current, next);
  // Finishing the GST settings issues every invoice that was waiting for them, now rather than at the next daily run.
  if (!gstReady(current.gst) && gstReady(next.gst)) {
    try {
      await retryPendingInvoices(deps);
    } catch (err) {
      logger.error('invoice backfill after GST set-up failed', { err });
    }
  }
  return next;
}

/** Public subset for the website (no templates or internal settings). */
export async function getPublicConfig(deps: Deps) {
  const c = await deps.repos.config.get();
  return {
    personalShoppingFeePct: c.personalShoppingFeePct,
    personalShopperPriceTolerancePct: c.personalShopperPriceTolerancePct ?? DEFAULT_CONFIG.personalShopperPriceTolerancePct,
    minimumServiceFeeInr: c.minimumServiceFeeInr,
    handlingFeeInr: c.handlingFeeInr,
    packagingFeeInr: c.packagingFeeInr,
    repackFeeInr: c.repackFeeInr,
    fragileProtectionPerItemInr: c.fragileProtectionPerItemInr,
    conciergeFeeFromInr: c.conciergeFeeFromInr,
    giftPackagingFromInr: c.giftPackagingFromInr,
    shippingHandlingFeePct: c.shippingHandlingFeePct,
    shippingHandlingFeeMinInr: c.shippingHandlingFeeMinInr,
    serviceAvailability: { ...DEFAULT_CONFIG.serviceAvailability, ...c.serviceAvailability },
    storagePolicyConfirmed: c.storagePolicyConfirmed,
    quotationValidityDays: c.quotationValidityDays,
    freeStorageDays: c.freeStorageDays,
    storageFeePerDayInr: c.storageFeePerDayInr,
    giftLocalDeliveryFeeInr: c.giftLocalDeliveryFeeInr,
    giftLocalDeliveryDays: c.giftLocalDeliveryDays,
    giftMinLeadDays: c.giftMinLeadDays,
    supportedCurrencies: c.supportedCurrencies,
    exchangeRates: c.exchangeRates,
    exchangeRatesUpdatedAt: c.exchangeRatesUpdatedAt,
    couriers: c.couriers.filter((x) => x.enabled),
    invoicesEnabled: gstReady(c.gst),
    // GST (%) on RootsLocker's own fees, shown on the website as CGST + SGST (half each).
    feeGstPct: c.gst.defaultRatePct,
    // What GST is charged on (Admin → GST), so the calculator and pricing pages charge as quotations do.
    gstApplyTo: gstApplyTo(c.gst),
    shipCheck: { whatsappNumber: c.shipCheck.whatsappNumber },
    // Public company details (also printed on the Terms page).
    business: { legalName: c.business.legalName, registeredAddress: c.business.registeredAddress, grievanceOfficerName: c.business.grievanceOfficerName, grievanceOfficerEmail: c.business.grievanceOfficerEmail },
    // The supplier (vendor) is internal and never sent to the website.
    carriers: c.carriers
      .filter((x) => x.enabled)
      .map((x) => ({
        code: x.code, name: x.name, rateCard: x.rateCard, volumetricDivisor: x.volumetricDivisor, weightStepKg: x.weightStepKg,
        serviceLevels: x.serviceLevels, serviceType: x.serviceType, dutiesIncluded: x.dutiesIncluded, validUntil: x.validUntil,
        extraCharges: x.extraCharges, shippingHandlingFeePct: x.shippingHandlingFeePct, enabled: true,
      })),
  };
}
