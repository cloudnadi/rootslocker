import Link from 'next/link';
import { Suspense } from 'react';
import { ShipChecker } from '@/components/ship-check/ShipChecker';
import { TopicLinks } from '@/components/ship-check/TopicLinks';
import { Eyebrow } from '@/components/site/Landing';
import { Loading } from '@/components/ui';
import { t } from '@/i18n';
import { pageMetadata } from '@/lib/seo';
import { topicCountryName } from '@/lib/ship-topic-copy';
import { hubCountries, publishedTopics } from '@/lib/ship-topics';
import { SHIP_TOPIC_COUNTRIES } from '@rootslocker/shared';

export const metadata = pageMetadata({ title: t('site.shipCheck.metaTitle'), description: t('site.shipCheck.metaDescription'), path: '/can-i-ship-this/', absoluteTitle: true });

export default function CanIShipThisPage() {
  const topics = publishedTopics();
  const hubs = hubCountries();
  return (
    <div className="bg-mist-100">
      <section className="mx-auto max-w-3xl px-4 pb-8 pt-10 sm:px-6 lg:pt-14">
        <Eyebrow>{t('site.shipCheck.eyebrow')}</Eyebrow>
        <h1 className="mt-4 font-display text-3xl font-bold leading-tight text-navy-900 sm:text-5xl">{t('site.shipCheck.title')}</h1>
        <p className="mt-4 text-base text-muted sm:text-lg">{t('site.shipCheck.intro')}</p>
      </section>
      <Suspense fallback={<Loading />}>
        <ShipChecker />
      </Suspense>
      <p className="mx-auto max-w-3xl px-4 pb-12 text-sm sm:px-6">
        <Link href="/prohibited-items/" className="font-semibold text-navy-800 underline underline-offset-2">{t('site.shipCheck.seeList')}</Link>
      </p>
      {topics.length > 0 && (
        <div className="mx-auto grid max-w-3xl gap-4 px-4 pb-16 sm:px-6">
          <TopicLinks pages={topics} title={t('site.shipTopics.links.indexTitle')} intro={t('site.shipTopics.links.indexIntro')} testId="ship-topic-index" />
          <ul className="flex flex-wrap gap-3 text-sm" data-testid="ship-topic-hubs">
            {hubs.map((c) => (
              <li key={c}>
                <Link href={`/can-i-ship-this/to/${c}/`} className="font-semibold text-navy-800 underline underline-offset-2">
                  {t('site.shipTopics.links.countryLink', { country: topicCountryName(SHIP_TOPIC_COUNTRIES[c]) })}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
