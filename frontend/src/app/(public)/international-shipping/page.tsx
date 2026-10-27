import { RedirectTo } from '@/components/site/RedirectTo';
import { env } from '@/lib/env';

/** Superseded by the shipping calculator. Static export: client redirect, not indexed. */
export const metadata = {
  title: 'International Shipping Fee Calculator',
  alternates: { canonical: `${env.siteUrl}/shipping-calculator/` },
  robots: { index: false, follow: true },
};

export default function InternationalShippingRedirect() {
  return <RedirectTo href="/shipping-calculator/" />;
}
