import type { MetadataRoute } from 'next';
import { env } from '@/lib/env';
import { LEGAL_SLUGS } from '@/lib/legal';

export const dynamic = 'force-static';

const PAGES = ['', 'how-it-works', 'personal-shopper', 'india-locker', 'international-shipping', 'gift-hampers', 'festival-boxes', 'diwali', 'onam', 'shop', 'pricing', 'faq', 'contact', 'register', 'login'];

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  return [
    ...PAGES.map((p) => ({ url: `${env.siteUrl}/${p ? `${p}/` : ''}`, lastModified: now, changeFrequency: 'weekly' as const, priority: p === '' ? 1 : 0.7 })),
    ...LEGAL_SLUGS.map((s) => ({ url: `${env.siteUrl}/legal/${s}/`, lastModified: now, changeFrequency: 'monthly' as const, priority: 0.3 })),
  ];
}
