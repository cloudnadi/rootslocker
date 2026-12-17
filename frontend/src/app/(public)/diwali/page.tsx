import { ProductGrid } from '@/components/marketing/ProductGrid';
import { TopicLinks } from '@/components/ship-check/TopicLinks';
import { SimplePage } from '@/components/marketing/Sections';
import { t } from '@/i18n';
import { catalogProducts } from '@/lib/catalog';
import { pageMetadata } from '@/lib/seo';
import { topicsForPlacement } from '@/lib/ship-topics';

export const metadata = pageMetadata({ title: t('festival.diwaliTitle'), description: t('festival.diwaliIntro'), path: '/diwali/' });

export default function Page() {
  return (
    <SimplePage title={t('festival.diwaliTitle')} intro={t('festival.diwaliIntro')}>
      <ProductGrid collection="diwali" catalog={catalogProducts()} />
      {topicsForPlacement('diwali').length > 0 && (
        <div className="mt-12">
          <TopicLinks pages={topicsForPlacement('diwali')} title={t('site.shipTopics.links.diwali')} testId="ship-topic-diwali" />
        </div>
      )}
    </SimplePage>
  );
}
