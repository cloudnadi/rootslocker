import type { MetadataRoute } from 'next';
import { env } from '@/lib/env';

export const dynamic = 'force-static';

export default function robots(): MetadataRoute.Robots {
  if (env.stage !== 'production') return { rules: [{ userAgent: '*', disallow: '/' }] };
  return {
    // /admin/ is deliberately not listed: naming it here would tell everyone where the portal is. Admin pages carry
    // noindex, and with the hidden entry path (modules/cdn) /admin/ answers 404 to anyone without the entry cookie.
    rules: [{ userAgent: '*', allow: '/', disallow: ['/account/', '/dev-login/'] }],
    sitemap: `${env.siteUrl}/sitemap.xml`,
  };
}
