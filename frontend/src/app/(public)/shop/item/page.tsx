import { Suspense } from 'react';
import { ProductBySlugQuery } from '@/components/marketing/ProductBySlugQuery';
import { Loading } from '@/components/ui';
import { t } from '@/i18n';
import { catalogProducts } from '@/lib/catalog';
import { env } from '@/lib/env';
import { pageMetadata } from '@/lib/seo';

// One URL for every product, rendered in the browser: products published since the last build
// use it until they get their own /shop/<slug>/ page. Search engines index those pages instead.
export const metadata = { ...pageMetadata({ title: t('shop.title'), description: t('shop.intro'), path: '/shop/item/' }), robots: { index: false, follow: env.stage === 'production' } };

export default function ProductPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
      <Suspense fallback={<Loading />}>
        <ProductBySlugQuery prerendered={catalogProducts().map((p) => p.slug)} />
      </Suspense>
    </div>
  );
}
