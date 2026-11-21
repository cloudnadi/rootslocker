import { RedirectTo } from '@/components/site/RedirectTo';
import { env } from '@/lib/env';

/** /pricing/ moved to /plans-pricing/. Static export: client redirect, not indexed, canonical to the new URL. */
export const metadata = {
  title: 'Plans & Pricing',
  description: 'This page has moved to RootsLocker Plans & Pricing, with fees, examples and shipping rates.',
  alternates: { canonical: `${env.siteUrl}/plans-pricing/` },
  robots: { index: false, follow: true },
};

export default function PricingRedirect() {
  return <RedirectTo href="/plans-pricing/" />;
}
