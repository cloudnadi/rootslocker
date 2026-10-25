import type { MetadataRoute } from 'next';
import { env } from '@/lib/env';
import { LEGAL_SLUGS } from '@/lib/legal';

export const dynamic = 'force-static';

const PAGES = ['', 'plans-pricing', 'shipping-calculator', 'can-i-ship-this', 'how-it-works', 'personal-shopper', 'india-locker', 'gift-hampers', 'festival-boxes', 'diwali', 'onam', 'shop', 'faq', 'contact', 'register', 'login'];

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  return [
    ...PAGES.map((p) => ({ url: `${env.siteUrl}/${p ? `${p}/` : ''}`, lastModified: now, changeFrequency: 'weekly' as const, priority: p === '' ? 1 : p === 'plans-pricing' || p === 'shipping-calculator' ? 0.9 : 0.7 })),
    ...LEGAL_SLUGS.map((s) => ({ url: `${env.siteUrl}/legal/${s}/`, lastModified: now, changeFrequency: 'monthly' as const, priority: 0.3 })),
  ];
}
