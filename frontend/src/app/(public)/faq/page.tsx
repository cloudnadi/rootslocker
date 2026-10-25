import { JsonLd } from '@/components/JsonLd';
import { SimplePage } from '@/components/marketing/Sections';
import { messages, t } from '@/i18n';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: t('faq.title'), description: t('brand.proposition'), path: '/faq/' });

export default function FaqPage() {
  const items = messages<{ q: string; a: string }[]>('faq.items');
  return (
    <SimplePage title={t('faq.title')}>
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          mainEntity: items.map((i) => ({ '@type': 'Question', name: i.q, acceptedAnswer: { '@type': 'Answer', text: i.a } })),
        }}
      />
      <div className="space-y-3">
        {items.map((i) => (
          <details key={i.q} className="group rounded-2xl border border-charcoal-900/10 bg-white p-5 open:shadow-card">
            <summary className="cursor-pointer list-none font-bold text-charcoal-950 marker:hidden">
              <span className="flex items-center justify-between gap-4">
                {i.q}
                <span className="text-accent-700 transition group-open:rotate-45" aria-hidden="true">+</span>
              </span>
            </summary>
            <p className="mt-3 text-charcoal-700">{i.a}</p>
          </details>
        ))}
      </div>
    </SimplePage>
  );
}
