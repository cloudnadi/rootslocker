import type { Metadata } from 'next';
import { env } from './env';
import { t } from '@/i18n';

/** Per-page metadata with canonical URL, Open Graph and Twitter/X cards. */
/** `absoluteTitle` skips the "%s | RootsLocker" template when the title already names the brand. */
export function pageMetadata({ title, description, path, absoluteTitle = false }: { title: string; description: string; path: string; absoluteTitle?: boolean }): Metadata {
  const url = `${env.siteUrl}${path}`;
  return {
    title: absoluteTitle ? { absolute: title } : title,
    description,
    alternates: { canonical: url },
    openGraph: { title, description, url, siteName: t('brand.name'), type: 'website', images: [{ url: `${env.siteUrl}/og-image.png`, width: 1200, height: 630 }] },
    twitter: { card: 'summary_large_image', title, description },
  };
}

export function organizationJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: 'RootsLocker',
    url: env.siteUrl,
    logo: `${env.siteUrl}/logo-mark.svg`,
    description: t('brand.proposition'),
    areaServed: 'Worldwide',
  };
}
