import { Suspense } from 'react';
import { ProductDetail } from '@/components/marketing/ProductDetail';
import { Loading } from '@/components/ui';
import { t } from '@/i18n';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: t('shop.title'), description: t('shop.intro'), path: '/shop/item/' });

export default function ProductPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
      <Suspense fallback={<Loading />}>
        <ProductDetail />
      </Suspense>
    </div>
  );
}
