/**
 * Website & service reference configuration — the single source for brand copy anchors,
 * featured destinations, service categories, transit planning ranges, origin defaults and
 * parcel-content categories. Used by the landing page, Plans & Pricing, the shipping
 * calculator and the backend quote-request validation.
 *
 * FEES are NOT here: they live in the admin-editable PlatformConfig (see config.ts) because
 * the quotation engine charges them; the pricing page and calculator read them from there.
 */
import { SUPPORTED_DESTINATIONS } from './destinations';

export const BRAND = {
  name: 'RootsLocker',
  legalName: 'ROOTSLOCKER GLOBAL PRIVATE LIMITED',
  tagline: 'From Indian Roots to Your Doorstep.',
  descriptor: 'Your Personal Shopper & Shipping Partner in India.',
  coreMessage: 'Shop from India. We’ll source, receive, consolidate and ship your purchases to you, wherever you are.',
} as const;

/**
 * Destinations featured on the landing page and offered by the shipping calculator.
 * Availability, prices, transit times and permitted items still depend on destination and carrier.
 */
export const FEATURED_DESTINATIONS: readonly string[] = SUPPORTED_DESTINATIONS.filter((d) => d.featured).map((d) => d.code);
export type FeaturedDestination = string;

/** Countries without a postcode system: the destination postcode is optional for these. */
export const POSTCODE_OPTIONAL = new Set<string>(['AE']);

/** Default shipment origin. The exact pickup PIN code is configured by operations (never invented). */
export const ORIGIN_DEFAULTS = { country: 'IN', region: 'Kerala' } as const;

export const SERVICE_KEYS = ['PERSONAL_SHOPPING', 'PARCEL_FORWARDING', 'CONSOLIDATION', 'CONCIERGE', 'GIFTING'] as const;
export type ServiceKey = (typeof SERVICE_KEYS)[number];

export const OPTIONAL_SERVICE_KEYS = ['GIFT_PACKAGING', 'EXTRA_STORAGE', 'SPECIAL_REPACKING', 'INSURANCE', 'URGENT_SOURCING'] as const;
export type OptionalServiceKey = (typeof OPTIONAL_SERVICE_KEYS)[number];

/**
 * AVAILABLE: offered now · ENQUIRE: offered on request, quoted individually ·
 * COMING_SOON: planned, not yet offered · DISABLED: hidden from the website.
 */
export const SERVICE_AVAILABILITY = ['AVAILABLE', 'ENQUIRE', 'COMING_SOON', 'DISABLED'] as const;
export type ServiceAvailability = (typeof SERVICE_AVAILABILITY)[number];

export const SHIPPING_SERVICE_TYPES = ['ECONOMY', 'EXPRESS'] as const;
export type ShippingServiceType = (typeof SHIPPING_SERVICE_TYPES)[number];

/**
 * Planning windows only — never a guarantee. Confirmed per carrier, route and destination
 * at quotation time; customs clearance and local delivery can add delays.
 */
export const TRANSIT_ESTIMATES: Record<ShippingServiceType, { min: number; max: number; unit: 'weeks' | 'businessDays'; mayBeLonger: boolean }> = {
  // Planning defaults (economy changed to 5–10 business days on 1 Dec 2026; express 3–7). A carrier's own window
  // (rate card `transit`, admin zone `estimatedDays`) replaces these, so the time can differ by carrier.
  ECONOMY: { min: 5, max: 10, unit: 'businessDays', mayBeLonger: true },
  EXPRESS: { min: 3, max: 7, unit: 'businessDays', mayBeLonger: false },
};

export const PARCEL_CONTENTS = ['GENERAL', 'CLOTHING_TEXTILES', 'GIFTS_HANDICRAFTS', 'BOOKS_DOCUMENTS', 'FOOD_SPECIAL', 'OTHER'] as const;
export type ParcelContents = (typeof PARCEL_CONTENTS)[number];

/** Content categories that always need a manual eligibility review before a quote is confirmed. */
export const CONTENTS_REQUIRING_REVIEW = new Set<ParcelContents>(['FOOD_SPECIAL', 'OTHER']);

/** Calculator weight presets (kg). Custom weights are accepted but only priced where data exists. */
export const WEIGHT_PRESETS_KG = [5, 10, 20] as const;

/** Typical box sizes offered as one-click defaults in the calculator (cm). Customers can still type their own. */
export const BOX_PRESETS = [
  { id: 'SMALL', lengthCm: 25, widthCm: 20, heightCm: 15 },
  { id: 'MEDIUM', lengthCm: 35, widthCm: 30, heightCm: 25 },
  { id: 'LARGE', lengthCm: 45, widthCm: 35, heightCm: 30 },
  { id: 'XLARGE', lengthCm: 60, widthCm: 40, heightCm: 40 },
] as const;

/** Support details shown on the Contact Us page and in the footer. */
export const SUPPORT_CONTACT = {
  email: 'support@rootslocker.com',
  /** WhatsApp and phone are the same number. International format without "+", as wa.me needs. */
  whatsappNumber: '917994972262',
  phoneDisplay: '+91 79949 72262',
  phoneHref: 'tel:+917994972262',
  hours: 'Mon–Sat 9:00–18:00 IST',
  replyTime: 'within 1 business day',
} as const;

/**
 * Company registration details shown on the About page and in the footer. Add GSTIN and IEC here
 * once they are issued; an empty value is not shown.
 */
export const COMPANY_REGISTRATION = {
  founded: 2026,
  cin: 'U46109KL2026PTC107682',
  gstin: '32AAQCR4888L1ZJ',
  iec: '',
} as const;

/** Topics on the Contact Us form. `?topic=<id>` on /contact/ preselects one. */
export const CONTACT_TOPICS = [
  { id: 'general', label: 'General' },
  { id: 'shipping-quote', label: 'Shipping quote' },
  { id: 'personal-shopping', label: 'Personal shopping' },
  { id: 'sourcing', label: 'Sourcing' },
  { id: 'gift-hampers', label: 'Gift hampers' },
  { id: 'packaging', label: 'Packaging & gift preparation' },
  { id: 'storage', label: 'Storage' },
  { id: 'insurance', label: 'Insurance' },
  { id: 'repacking', label: 'Repacking' },
  { id: 'partnership', label: 'Partnership' },
] as const;
export type ContactTopic = (typeof CONTACT_TOPICS)[number]['id'];
export const CONTACT_TOPIC_IDS = CONTACT_TOPICS.map((t) => t.id) as [ContactTopic, ...ContactTopic[]];
export const isContactTopic = (v: string | null | undefined): v is ContactTopic => !!v && (CONTACT_TOPIC_IDS as readonly string[]).includes(v);

/** Which Contact topic each optional service's "Request a quote" link opens. */
export const OPTIONAL_SERVICE_TOPIC: Record<OptionalServiceKey, ContactTopic> = {
  GIFT_PACKAGING: 'packaging',
  EXTRA_STORAGE: 'storage',
  SPECIAL_REPACKING: 'repacking',
  INSURANCE: 'insurance',
  URGENT_SOURCING: 'sourcing',
};
