import { RedirectTo } from '@/components/site/RedirectTo';
import { env } from '@/lib/env';

/** Superseded by the shipping calculator. Static export: client redirect, not indexed. */
export const metadata = {
  title: 'International Shipping Fee Calculator',
  description: 'This page has moved to the RootsLocker shipping calculator, where you can estimate the cost of shipping from India.',
  alternates: { canonical: `${env.siteUrl}/shipping-calculator/` },
  robots: { index: false, follow: true },
};

export default function InternationalShippingRedirect() {
  return <RedirectTo href="/shipping-calculator/" />;
}
