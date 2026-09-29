import type { CurrencyCode } from './currency';
import type { NotificationEvent, RestrictionFlag } from './statuses';

export interface RateCardZone {
  /** e.g. "ZONE_ASIA" */
  zone: string;
  countries: string[];
  /** INR minor units. */
  baseInr: number;
  perKgInr: number;
  estimatedDays: { min: number; max: number };
}

export interface CarrierConfig {
  code: string; // DHL | FEDEX | UPS | INDIA_POST | custom
  name: string;
  enabled: boolean;
  serviceLevels: { code: string; name: string }[];
  /** Admin-maintained rate card used for *estimates only*. Final price is always quoted. */
  rateCard: RateCardZone[];
  /** Volumetric divisor (cm³/kg), typically 5000. */
  volumetricDivisor: number;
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
  personalShoppingFeePct: number;
  minimumServiceFeeInr: number;
  handlingFeeInr: number;
  packagingFeeInr: number;
  repackFeeInr: number;
  freeStorageDays: number;
  storageFeePerDayInr: number;
  storageReminderDaysBefore: number;
  minimumShipmentValueInr: number;
  quotationValidityDays: number;
  /** Gift hampers: flat delivery fee within India (INR paise), lead time and delivery window. */
  giftLocalDeliveryFeeInr: number;
  giftMinLeadDays: number;
  giftLocalDeliveryDays: { min: number; max: number };
  giftMessageMaxLength: number;
  supportedCountries: string[];
  supportedCurrencies: CurrencyCode[];
  /** INR per 1 unit of currency. Admin-maintained; snapshot onto every quotation. */
  exchangeRates: Partial<Record<CurrencyCode, number>>;
  carriers: CarrierConfig[];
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
export const DEFAULT_CONFIG: PlatformConfig = {
  version: 0,
  updatedAt: '1970-01-01T00:00:00.000Z',
  updatedBy: 'system',
  personalShoppingFeePct: 10,
  minimumServiceFeeInr: 50000,
  handlingFeeInr: 20000,
  packagingFeeInr: 30000,
  repackFeeInr: 25000,
  freeStorageDays: 45,
  storageFeePerDayInr: 2000,
  storageReminderDaysBefore: 7,
  minimumShipmentValueInr: 0,
  quotationValidityDays: 7,
  giftLocalDeliveryFeeInr: 15000,
  giftMinLeadDays: 3,
  giftLocalDeliveryDays: { min: 3, max: 7 },
  giftMessageMaxLength: 300,
  // Worldwide by default; administrators can narrow this list in Configuration.
  supportedCountries: ['AE', 'AU', 'BE', 'BH', 'CA', 'CH', 'DE', 'ES', 'FR', 'GB', 'HK', 'IE', 'IT', 'JP', 'KR', 'KW', 'MY', 'NL', 'NZ', 'OM', 'QA', 'SA', 'SE', 'SG', 'US'],
  supportedCurrencies: ['INR', 'JPY', 'USD', 'GBP', 'EUR', 'AUD', 'SGD', 'AED'],
  exchangeRates: {},
  carriers: [
    { code: 'DHL', name: 'DHL Express', enabled: true, serviceLevels: [{ code: 'EXPRESS', name: 'Express Worldwide' }], rateCard: [], volumetricDivisor: 5000 },
    { code: 'FEDEX', name: 'FedEx', enabled: true, serviceLevels: [{ code: 'IP', name: 'International Priority' }, { code: 'IE', name: 'International Economy' }], rateCard: [], volumetricDivisor: 5000 },
    { code: 'UPS', name: 'UPS', enabled: true, serviceLevels: [{ code: 'SAVER', name: 'Worldwide Saver' }], rateCard: [], volumetricDivisor: 5000 },
    { code: 'INDIA_POST', name: 'India Post', enabled: true, serviceLevels: [{ code: 'EMS', name: 'EMS Speed Post' }, { code: 'AIR', name: 'International Air Parcel' }], rateCard: [], volumetricDivisor: 5000 },
  ],
  countryRestrictions: {},
  notificationTemplates: {},
  business: {
    legalName: 'ROOTSLOCKER',
    registeredAddress: 'ADDRESS TO BE CONFIGURED',
    supportEmail: 'support@rootslocker.com',
    grievanceOfficerName: 'Grievance Officer',
    grievanceOfficerEmail: 'grievance@rootslocker.com',
    jurisdiction: 'JURISDICTION TO BE CONFIGURED',
  },
  warehouse: {
    id: 'IN-01',
    name: 'ROOTSLOCKER India Hub',
    line1: 'ADDRESS TO BE CONFIGURED',
    city: 'City',
    state: 'State',
    pin: '000000',
    country: 'India',
    phone: '+91 00000 00000',
  },
};
