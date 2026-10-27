import { ProductGrid } from '@/components/marketing/ProductGrid';
import { SimplePage } from '@/components/marketing/Sections';
import { t } from '@/i18n';
import { catalogProducts } from '@/lib/catalog';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: t('festival.onamTitle'), description: t('festival.onamIntro'), path: '/onam/' });

export default function Page() {
  return (
    <SimplePage title={t('festival.onamTitle')} intro={t('festival.onamIntro')}>
      <ProductGrid collection="onam" catalog={catalogProducts()} />
    </SimplePage>
  );
}
