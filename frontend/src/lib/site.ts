/**
 * Website configuration that comes from the build environment (never secrets).
 * Business contact details are deliberately NOT hard-coded: until NEXT_PUBLIC_CONTACT_EMAIL is
 * set, the website sends people to the contact form instead of showing an invented address.
 */
export const siteConfig = {
  contactEmail: process.env.NEXT_PUBLIC_CONTACT_EMAIL || null,
  /** Analytics stays off until a provider is configured and this flag is set. */
  analyticsEnabled: process.env.NEXT_PUBLIC_ANALYTICS_ENABLED === 'true',
  /** Hero image: replace with licensed photography by setting this path (in /public). */
  heroImage: process.env.NEXT_PUBLIC_HERO_IMAGE || null,
};

export const contactHref = () => (siteConfig.contactEmail ? `mailto:${siteConfig.contactEmail}` : '/contact/');
