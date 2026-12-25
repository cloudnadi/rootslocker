import { DEFAULT_COURIERS, type CourierConfig } from './couriers';
import { DEFAULT_GST, type GstSettings } from './gst';
import { DEFAULT_REWARDS_SETTINGS, type RewardsSettings } from './benefits/credit';
import { DEFAULT_REFERRAL_SETTINGS, type ReferralSettings } from './benefits/referrals';
import { DEFAULT_NEW_YEAR_OFFER_SETTINGS, type NewYearOfferSettings } from './benefits/new-year';
import { DEFAULT_WELCOME_OFFER_SETTINGS, type WelcomeOfferSettings } from './benefits/welcome';
import { DEFAULT_REPACK_EFFECTS, type RepackEffects } from './repack';
import { DEFAULT_CUSTOMS_DUTY, type CustomsDutySettings } from './customs-duty';
import type { CurrencyCode } from './currency';
import type { NotificationEvent, RestrictionFlag } from './statuses';
import type { OptionalServiceKey, ServiceAvailability, ServiceKey } from './site';

/**
 * One price step of a weight-step rate card. A step covers chargeable weights above the previous
 * step's `upToKg` up to and including its own `upToKg` (the first step starts at `fromKg`, default 0).
 * Give EITHER a fixed `amountInr` for the step OR `ratePerKgInr` (price = rate × chargeable weight).
 * Enter every row of a carrier's table for exact prices; weights outside the steps are never priced.
 */
export interface RateStep {
  upToKg: number;
  /** Lowest weight this step accepts (normally only on the first step, e.g. a service from 6 kg). */
  fromKg?: number;
  /** Fixed price for the step, INR minor units (paise). */
  amountInr?: number;
  /** Price per chargeable kg for the step, INR minor units (paise). */
  ratePerKgInr?: number;
}

/**
 * A zone is priced EITHER by weight steps (like a carrier tariff table) OR by a straight line
 * (base + per kg). Steps take precedence. Weights above the last step are never priced —
 * the customer is asked to request a quote.
 */
export interface RateCardZone {
  /** e.g. "ZONE_ASIA" */
  zone: string;
  countries: string[];
  /** Weight-step prices, ascending by upToKg. */
  steps?: RateStep[];
  /** Straight-line pricing (INR minor units), used only when there are no steps. */
  baseInr?: number;
  perKgInr?: number;
  estimatedDays: { min: number; max: number };
}

export interface CarrierConfig {
  code: string; // DHL | FEDEX | UPS | INDIA_POST | custom (e.g. a vendor service)
  /** Shown to customers — use a service name, not a supplier's brand, for vendor services. */
  name: string;
  /** Economy or express. Defaults by code for DHL/FEDEX/UPS (express) and INDIA_POST (economy). */
  serviceType?: 'ECONOMY' | 'EXPRESS';
  /** Supplier this service is bought from (internal; never shown on the website). */
  vendor?: string;
  /** Destination customs duty and import taxes are included in this service's price. */
  dutiesIncluded?: boolean;
  /** Last day (YYYY-MM-DD) these rates may be used — e.g. a promotional offer. */
  validUntil?: string;
  /** Extra charges customers should know about, shown under "Not included". */
  extraCharges?: string[];
  enabled: boolean;
  /**
   * Shipping handling fee for this carrier, % of its shipping charge. Absent = the platform-wide
   * `shippingHandlingFeePct`. The platform minimum (`shippingHandlingFeeMinInr`) still applies.
   */
  shippingHandlingFeePct?: number;
  serviceLevels: { code: string; name: string }[];
  /** Admin-maintained rate card used for *estimates only*. Final price is always quoted. */
  rateCard: RateCardZone[];
  /** Volumetric divisor (cm³/kg), typically 5000. */
  volumetricDivisor: number;
  /** Chargeable weight is rounded up to this step (kg). Default 0.5. */
  weightStepKg?: number;
}

export interface NotificationTemplate {
  subject: string;
  body: string; // plain text with {{placeholders}}
}

/**
 * Platform configuration — admin-editable, versioned and audited.
 * Monetary values are INR minor units (paise).
 */
export interface PlatformConfig {
  version: number;
  updatedAt: string;
  updatedBy: string;
  /** Personal Shopper fee: % of product value, with a minimum per order. */
  personalShoppingFeePct: number;
  /**
   * Personal Shopper: how far (±%) the shop's final bill may differ from the quoted product price. Within it we buy
   * without asking and the difference is added to or deducted from the customer's final bill (the shipping
   * quotation); above it we ask the customer before buying.
   */
  personalShopperPriceTolerancePct: number;
  minimumServiceFeeInr: number;
  /** Per item received into a locker. 0 = included in the forwarding & consolidation fee. */
  handlingFeeInr: number;
  /** Parcel forwarding & consolidation fee, charged once per OUTBOUND shipment. */
  packagingFeeInr: number;
  /** Repacking: remove the seller boxes (charged only when requested, once per shipment). */
  repackFeeInr: number;
  /** Repacking: extra protection for fragile items, per protected item. */
  fragileProtectionPerItemInr: number;
  /** How much each repacking option may change the estimated weight. */
  repackEffects: RepackEffects;
  /** Local Sourcing & Concierge: starting price per request (complex requests are quoted). */
  conciergeFeeFromInr: number;
  /** Gift preparation: starting price. (Stored as `giftPackagingFromInr`; the website's GIFT_PACKAGING service is the same thing.) */
  giftPackagingFromInr: number;
  /**
   * Pickup arrangement fee: RootsLocker's fee for arranging a pickup in India (our staff or a courier collect the goods
   * and bring them to the hub), per pickup (INR paise). The courier's actual charge is entered by staff on the quotation
   * as the pickup carrier charge; customers see the two as one "Pickup" price. 0 = no arrangement fee. Older saved
   * configurations have no value: read as 0.
   */
  localPickupFeeInr: number;
  /** RootsLocker handling fee on international shipping: max(carrier cost × pct, minimum). */
  shippingHandlingFeePct: number;
  shippingHandlingFeeMinInr: number;
  /** Website availability of each service and optional service. */
  serviceAvailability: Record<ServiceKey | OptionalServiceKey, ServiceAvailability>;
  /** Team addresses alerted about new website enquiries and held exchange-rate updates. */
  enquiryAlertEmails: string[];
  /** E-mail an acknowledgement to people who send a quote request or contact message. */
  enquiryAcknowledgements: boolean;
  /**
   * "Can I ship this?" checker. Destinations, rules and categories are data (Admin → Can I Ship).
   * `dailyClassificationLimit` caps AI classifications per day (cached results don't count);
   * `storeDomains` are the shops whose product pages may be read.
   */
  shipCheck: { whatsappNumber: string; dailyClassificationLimit: number; storeDomains: string[] };
  /** Until true, the website does not advertise a free-storage period. */
  storagePolicyConfirmed: boolean;
  freeStorageDays: number;
  storageFeePerDayInr: number;
  storageReminderDaysBefore: number;
  minimumShipmentValueInr: number;
  quotationValidityDays: number;
  /**
   * How long an unpaid order keeps the discount code or automatic offer it was placed with (hours). After that, or when
   * the quotation's validity ends if that is sooner, the order is cancelled and the offer use released; a quotation
   * opens again for the customer to approve. Bank-transfer payments awaiting confirmation are not affected.
   */
  offerHoldHours: number;
  /** Gift hampers: flat delivery fee within India (INR paise), lead time and delivery window. */
  giftLocalDeliveryFeeInr: number;
  giftMinLeadDays: number;
  giftLocalDeliveryDays: { min: number; max: number };
  giftMessageMaxLength: number;
  supportedCurrencies: CurrencyCode[];
  /** INR per 1 unit of currency. Snapshot onto every quotation. */
  exchangeRates: Partial<Record<CurrencyCode, number>>;
  /** When and where the exchange rates came from (set automatically). */
  exchangeRatesUpdatedAt?: string;
  exchangeRatesSource?: string;
  /**
   * Daily automatic exchange-rate update. `marginPct` lowers each market rate (INR per unit) so the
   * customer's converted amount covers payment conversion costs; a currency whose new rate moves
   * more than `maxDailyChangePct` from the current one is NOT applied and the team is alerted.
   */
  fxAutoUpdate: { enabled: boolean; marginPct: number; maxDailyChangePct: number };
  carriers: CarrierConfig[];
  /** Approximate destination customs duty and import tax, shown in the staff calculator and on shipping quotations. */
  customsDuty: CustomsDutySettings;
  /** Courier master data for the expected-package form (Admin → Couriers). */
  couriers: CourierConfig[];
  /** GST invoice settings (Admin → Configuration → GST). */
  gst: GstSettings;
  /** RootsLocker Credit (Customer Benefits, Phase 2). */
  rewards: RewardsSettings;
  /** Referrals (Customer Benefits, Phase 2). */
  referrals: ReferralSettings;
  /** Welcome offer for customers who signed up but have not ordered yet (Admin → Offers & codes → Welcome offer). */
  welcomeOffer: WelcomeOfferSettings;
  /** New Year offer on shopping requests made during it (Admin → New Year offer). */
  newYearOffer: NewYearOfferSettings;
  /** Restriction flags that block shipping to specific countries. */
  countryRestrictions: Record<string, RestrictionFlag[]>;
  notificationTemplates: Partial<Record<NotificationEvent, NotificationTemplate>>;
  /**
   * Business and legal details shown on the legal pages (terms, privacy, grievance redressal).
   * Indian e-commerce and IT rules require a named grievance officer with contact details.
   */
  business: {
    legalName: string;
    registeredAddress: string;
    supportEmail: string;
    grievanceOfficerName: string;
    grievanceOfficerEmail: string;
    /** City whose courts have jurisdiction, e.g. "Kochi, Kerala". */
    jurisdiction: string;
  };
  warehouse: {
    id: string;
    name: string;
    line1: string;
    line2?: string;
    city: string;
    state: string;
    pin: string;
    country: string;
    phone: string;
  };
}

/**
 * Defaults used when no configuration has been saved yet.
 * Rate cards are intentionally EMPTY: estimates show "quote on request" until an
 * administrator enters verified carrier rates. The warehouse address is a placeholder
 * that MUST be replaced before launch (flagged in the admin portal).
 */
/**
 * The published storage rule (Locker Terms): free days per item, then a daily fee for the whole locker (paise).
 * The defaults for billing and the website until a value is saved in Admin → Configuration, which then decides.
 */
export const STORAGE_POLICY = { freeDays: 45, feePerDayInr: 2500 } as const;

export const DEFAULT_CONFIG: PlatformConfig = {
  version: 0,
  updatedAt: '1970-01-01T00:00:00.000Z',
  updatedBy: 'system',
  // Proposed launch prices — change in Admin → Configuration; every page and quotation follows.
  personalShoppingFeePct: 7,
  personalShopperPriceTolerancePct: 5,
  minimumServiceFeeInr: 19900,
  handlingFeeInr: 0,
  packagingFeeInr: 24900,
  repackFeeInr: 25000,
  // Proposed launch values, to be confirmed: the price per fragile item and the weight estimates below.
  fragileProtectionPerItemInr: 14900,
  repackEffects: DEFAULT_REPACK_EFFECTS,
  conciergeFeeFromInr: 99900,
  giftPackagingFromInr: 19900,
  // No arrangement fee until one is set in Admin → Configuration (the carrier charge is entered per quotation).
  localPickupFeeInr: 0,
  shippingHandlingFeePct: 10,
  shippingHandlingFeeMinInr: 9900,
  serviceAvailability: {
    PERSONAL_SHOPPING: 'AVAILABLE',
    PARCEL_FORWARDING: 'AVAILABLE',
    CONSOLIDATION: 'AVAILABLE',
    CONCIERGE: 'ENQUIRE',
    GIFTING: 'ENQUIRE',
    GIFT_PACKAGING: 'ENQUIRE',
    EXTRA_STORAGE: 'ENQUIRE',
    SPECIAL_REPACKING: 'ENQUIRE',
    INSURANCE: 'ENQUIRE',
    URGENT_SOURCING: 'ENQUIRE',
  },
  storagePolicyConfirmed: false,
  enquiryAlertEmails: [],
  enquiryAcknowledgements: true,
  shipCheck: {
    whatsappNumber: '917994972262',
    dailyClassificationLimit: 500,
    storeDomains: [
      'amazon.in', 'amzn.in', 'amzn.to', 'flipkart.com', 'nykaa.com', 'myntra.com', 'ajio.com', 'meesho.com',
      'tatacliq.com', 'bigbasket.com', 'jiomart.com', 'firstcry.com', 'snapdeal.com', 'purplle.com', 'croma.com',
    ],
  },
  freeStorageDays: STORAGE_POLICY.freeDays,
  storageFeePerDayInr: STORAGE_POLICY.feePerDayInr,
  storageReminderDaysBefore: 7,
  minimumShipmentValueInr: 0,
  quotationValidityDays: 7,
  offerHoldHours: 48,
  giftLocalDeliveryFeeInr: 15000,
  giftMinLeadDays: 3,
  giftLocalDeliveryDays: { min: 3, max: 7 },
  giftMessageMaxLength: 300,
  supportedCurrencies: ['INR', 'JPY', 'USD', 'GBP', 'EUR', 'AUD', 'CAD', 'SGD', 'AED'],
  exchangeRates: {},
  fxAutoUpdate: { enabled: true, marginPct: 2, maxDailyChangePct: 5 },
  carriers: [
    { code: 'DHL', name: 'DHL Express', enabled: false, serviceLevels: [{ code: 'EXPRESS', name: 'Express Worldwide' }], rateCard: [], volumetricDivisor: 5000 },
    { code: 'FEDEX', name: 'FedEx', enabled: false, serviceLevels: [{ code: 'IP', name: 'International Priority' }, { code: 'IE', name: 'International Economy' }], rateCard: [], volumetricDivisor: 5000 },
    { code: 'UPS', name: 'UPS', enabled: false, serviceLevels: [{ code: 'SAVER', name: 'Worldwide Saver' }], rateCard: [], volumetricDivisor: 5000 },
    { code: 'INDIA_POST', name: 'India Post', enabled: true, shippingHandlingFeePct: 7.5, serviceLevels: [{ code: 'EMS', name: 'EMS Speed Post' }, { code: 'AIR', name: 'International Air Parcel' }], rateCard: [], volumetricDivisor: 5000 },
  ],
  customsDuty: DEFAULT_CUSTOMS_DUTY,
  couriers: DEFAULT_COURIERS,
  gst: DEFAULT_GST,
  rewards: DEFAULT_REWARDS_SETTINGS,
  referrals: DEFAULT_REFERRAL_SETTINGS,
  welcomeOffer: DEFAULT_WELCOME_OFFER_SETTINGS,
  newYearOffer: DEFAULT_NEW_YEAR_OFFER_SETTINGS,
  countryRestrictions: {},
  notificationTemplates: {},
  business: {
    legalName: 'ROOTSLOCKER GLOBAL PRIVATE LIMITED',
    registeredAddress: 'ADDRESS TO BE CONFIGURED',
    supportEmail: 'support@rootslocker.com',
    grievanceOfficerName: 'Manager',
    grievanceOfficerEmail: 'grievance@rootslocker.com',
    jurisdiction: 'JURISDICTION TO BE CONFIGURED',
  },
  warehouse: {
    id: 'IN-01',
    name: 'RootsLocker India Hub',
    line1: 'ADDRESS TO BE CONFIGURED',
    city: 'City',
    state: 'State',
    pin: '000000',
    country: 'India',
    phone: '+91 00000 00000',
  },
};

/**
 * The shipping handling fee rule for a carrier: its own % when set, else the platform-wide %, always with the
 * platform minimum. Same shape as the calculator's HandlingFeeRule.
 */
export function shippingHandlingFor(
  config: { shippingHandlingFeePct?: number; shippingHandlingFeeMinInr?: number; carriers?: Pick<CarrierConfig, 'code' | 'shippingHandlingFeePct'>[] },
  carrierCode?: string,
): { pct: number; minInr: number } {
  const own = carrierCode ? config.carriers?.find((c) => c.code === carrierCode)?.shippingHandlingFeePct : undefined;
  return { pct: own !== undefined && own >= 0 ? own : (config.shippingHandlingFeePct ?? 0), minInr: config.shippingHandlingFeeMinInr ?? 0 };
}

/**
 * The shipping handling % as customers read it: one figure ("12.5%") when every switched-on carrier uses the
 * same %, else each carrier's own ("12.5% India Post, 10% FedEx").
 */
export function shippingHandlingPctText(config: { shippingHandlingFeePct: number; carriers?: Pick<CarrierConfig, 'name' | 'enabled' | 'shippingHandlingFeePct'>[] }): string {
  const on = (config.carriers ?? []).filter((c) => c.enabled !== false);
  const pctOf = (c: Pick<CarrierConfig, 'shippingHandlingFeePct'>) => c.shippingHandlingFeePct ?? config.shippingHandlingFeePct;
  const distinct = [...new Set(on.map(pctOf))];
  if (distinct.length <= 1) return `${distinct[0] ?? config.shippingHandlingFeePct}%`;
  return on.map((c) => `${pctOf(c)}% ${c.name}`).join(', ');
}

/**
 * The forwarding & consolidation fee (INR paise): one platform-wide fee, whichever carrier ships the parcel, so the
 * locker, Plans & Pricing, the calculator and the quotation always show the same figure. (Carriers used to have their
 * own fee; a stored `forwardingFeeInr` on a carrier is ignored and dropped at the next save.)
 */
export function forwardingFeeFor(config: { packagingFeeInr: number }): number {
  return config.packagingFeeInr;
}
