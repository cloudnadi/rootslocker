import Link from 'next/link';
import { SimplePage } from '@/components/marketing/Sections';
import { t } from '@/i18n';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: t('festival.title'), description: t('festival.intro'), path: '/festival-boxes/' });

export default function FestivalBoxesPage() {
  return (
    <SimplePage title={t('festival.title')} intro={t('festival.intro')}>
      <ul className="grid gap-6 md:grid-cols-2">
        {[
          ['/diwali/', 'festival.diwaliTitle', 'festival.diwaliIntro'],
          ['/onam/', 'festival.onamTitle', 'festival.onamIntro'],
        ].map(([href, title, intro]) => (
          <li key={href} className="rounded-3xl bg-charcoal-900 p-8 text-ivory-100">
            <h2 className="font-serif text-2xl text-gold-300">{t(title!)}</h2>
            <p className="mt-2 text-ivory-300">{t(intro!)}</p>
            <Link href={href!} className="mt-6 inline-block font-bold text-gold-400 hover:text-gold-300">{t('services.collections.cta')} →</Link>
          </li>
        ))}
      </ul>
    </SimplePage>
  );
}
