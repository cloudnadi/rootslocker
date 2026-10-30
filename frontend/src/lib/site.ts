/**
 * Website configuration that comes from the build environment (never secrets).
 * Business contact details are deliberately NOT hard-coded: the website sends people to the
 * Contact Us page (a form) instead of showing a mailbox address.
 */
export const siteConfig = {
  /** Analytics stays off until a provider is configured and this flag is set. */
  analyticsEnabled: process.env.NEXT_PUBLIC_ANALYTICS_ENABLED === 'true',
  /** Hero image: replace with licensed photography by setting this path (in /public). */
  heroImage: process.env.NEXT_PUBLIC_HERO_IMAGE || null,
};

/** Where every "Contact us" link points: the Contact Us page. */
export const contactHref = () => '/contact/';

/** Where each "Our services" card on the home page leads. */
export const SERVICE_HREF = {
  PERSONAL_SHOPPING: '/personal-shopper/',
  PARCEL_FORWARDING: '/india-locker/',
  CONSOLIDATION: '/india-locker/#consolidation',
  CONCIERGE: '/contact/?topic=sourcing',
  GIFTING: '/gift-hampers/',
} as const;

/** The calculator with one destination preselected (the home page's destination tiles). */
export const calculatorHref = (countryCode: string) => `/shipping-calculator/?country=${countryCode}`;
/** The calculator listing only the European Union countries. */
export const CALCULATOR_EUROPE_HREF = '/shipping-calculator/?region=eu';
