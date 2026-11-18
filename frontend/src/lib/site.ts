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
  /** Shown in the footer ("Payments are processed by …"). The integrated provider is Razorpay (docs/payments.md): confirm before launch. */
  paymentProvider: process.env.NEXT_PUBLIC_PAYMENT_PROVIDER || 'Razorpay',
};

/** Social profiles for the footer. A link appears only when its URL is set in the build environment [CONFIRM URLs]. */
export const SOCIAL_LINKS = (
  [
    ['Instagram', process.env.NEXT_PUBLIC_SOCIAL_INSTAGRAM],
    ['Facebook', process.env.NEXT_PUBLIC_SOCIAL_FACEBOOK],
    ['YouTube', process.env.NEXT_PUBLIC_SOCIAL_YOUTUBE],
    ['LinkedIn', process.env.NEXT_PUBLIC_SOCIAL_LINKEDIN],
  ] as const
).flatMap(([label, href]) => (href ? [{ label, href }] : []));

/** wa.me link with a prefilled message. `number` is digits with the country code (917994972262). */
export const whatsappHref = (number: string, message: string) => `https://wa.me/${number.replace(/\D/g, '')}?text=${encodeURIComponent(message)}`;

/** The admin configuration ships with "ADDRESS TO BE CONFIGURED" until the real address is entered; never show that publicly. */
export const isConfigured = (value?: string) => !!value && !/TO BE CONFIGURED/i.test(value);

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
