import { JsonLd } from '@/components/JsonLd';
import { FaqBrowser } from '@/components/marketing/FaqBrowser';
import { SimplePage } from '@/components/marketing/Sections';
import { fillDestinations } from '@rootslocker/shared';
import { BUILD_SUPPORTED_COUNTRIES } from '@/lib/destinations';
import { messages, t } from '@/i18n';
import type { FaqItem } from '@/lib/faq';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: t('faq.title'), description: t('brand.proposition'), path: '/faq/' });

export default function FaqPage() {
  const items = messages<FaqItem[]>('faq.items');
  const groups = messages<{ id: string; title: string }[]>('faq.groups');
  return (
    <SimplePage title={t('faq.title')}>
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          mainEntity: items.map((i) => ({ '@type': 'Question', name: i.q, acceptedAnswer: { '@type': 'Answer', text: fillDestinations(i.a, BUILD_SUPPORTED_COUNTRIES) } })),
        }}
      />
      <FaqBrowser groups={groups} items={items} />
    </SimplePage>
  );
}
