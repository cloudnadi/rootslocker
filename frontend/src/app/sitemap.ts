import type { MetadataRoute } from 'next';
import { catalogProducts } from '@/lib/catalog';
import { env } from '@/lib/env';
import { LEGAL_SLUGS } from '@/lib/legal';

export const dynamic = 'force-static';

// Seasonal pages (festival-boxes, diwali, onam) are left out: they are only filled around each festival.
const PAGES = ['', 'plans-pricing', 'shipping-calculator', 'can-i-ship-this', 'prohibited-items', 'how-it-works', 'personal-shopper', 'personal-shopper/request', 'india-locker', 'gift-hampers', 'track', ...(catalogProducts().length ? ['shop'] : []), 'faq', 'about', 'contact', 'register', 'login'];

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  return [
    ...PAGES.map((p) => ({ url: `${env.siteUrl}/${p ? `${p}/` : ''}`, lastModified: now, changeFrequency: 'weekly' as const, priority: p === '' ? 1 : p === 'plans-pricing' || p === 'shipping-calculator' ? 0.9 : 0.7 })),
    ...LEGAL_SLUGS.map((s) => ({ url: `${env.siteUrl}/legal/${s}/`, lastModified: now, changeFrequency: 'monthly' as const, priority: 0.3 })),
    ...catalogProducts().map((p) => ({
      url: `${env.siteUrl}/shop/${p.slug}/`,
      lastModified: p.updatedAt ? new Date(p.updatedAt) : now,
      changeFrequency: 'weekly' as const,
      priority: 0.6,
      ...(p.images.length ? { images: p.images.map((i) => `${env.siteUrl}${i}`) } : {}),
    })),
  ];
}
