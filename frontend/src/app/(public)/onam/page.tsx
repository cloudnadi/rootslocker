import { ProductGrid } from '@/components/marketing/ProductGrid';
import { TopicLinks } from '@/components/ship-check/TopicLinks';
import { SimplePage } from '@/components/marketing/Sections';
import { t } from '@/i18n';
import { catalogProducts } from '@/lib/catalog';
import { pageMetadata } from '@/lib/seo';
import { topicsForPlacement } from '@/lib/ship-topics';

export const metadata = pageMetadata({ title: t('festival.onamTitle'), description: t('festival.onamIntro'), path: '/onam/' });

export default function Page() {
  return (
    <SimplePage title={t('festival.onamTitle')} intro={t('festival.onamIntro')}>
      <ProductGrid collection="onam" catalog={catalogProducts()} />
      {topicsForPlacement('onam').length > 0 && (
        <div className="mt-12">
          <TopicLinks pages={topicsForPlacement('onam')} title={t('site.shipTopics.links.onam')} testId="ship-topic-onam" />
        </div>
      )}
    </SimplePage>
  );
}
