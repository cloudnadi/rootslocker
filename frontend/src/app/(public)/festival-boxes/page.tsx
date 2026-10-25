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
          <li key={href} className="rounded-3xl bg-navy-800 p-8 text-mist-100">
            <h2 className="font-display text-2xl text-accent-300">{t(title!)}</h2>
            <p className="mt-2 text-mist-300">{t(intro!)}</p>
            <Link href={href!} className="mt-6 inline-block font-bold text-accent-400 hover:text-accent-300">{t('services.collections.cta')} →</Link>
          </li>
        ))}
      </ul>
    </SimplePage>
  );
}
