import Link from 'next/link';
import { notFound } from 'next/navigation';
import { shipTopicCountry } from '@rootslocker/shared';
import { TopicLinks } from '@/components/ship-check/TopicLinks';
import { Eyebrow } from '@/components/site/Landing';
import { t } from '@/i18n';
import { pageMetadata } from '@/lib/seo';
import { topicCountryName } from '@/lib/ship-topic-copy';
import { hubCountries, topicsForCountry } from '@/lib/ship-topics';

/** One page per country with at least one published topic, listing every published topic with its verdict. */
export const dynamicParams = false;
// Placeholder for a static export with nothing published ("_" is never a country slug); it renders the 404 page.
const NONE = '_';
export function generateStaticParams() {
  const countries = hubCountries();
  return countries.length ? countries.map((country) => ({ country })) : [{ country: NONE }];
}

function hub(slug: string) {
  const code = shipTopicCountry(slug);
  const pages = code ? topicsForCountry(slug) : [];
  return code && pages.length ? { code, pages, country: topicCountryName(code) } : undefined;
}

export async function generateMetadata({ params }: { params: Promise<{ country: string }> }) {
  const slug = (await params).country;
  const h = hub(slug);
  if (!h) return {};
  return pageMetadata({ title: t('site.shipTopics.hub.metaTitle', { country: h.country }), description: t('site.shipTopics.hub.metaDescription', { country: h.country }), path: `/can-i-ship-this/to/${slug}/` });
}

export default async function ShipTopicHubPage({ params }: { params: Promise<{ country: string }> }) {
  const slug = (await params).country;
  const h = hub(slug);
  if (!h) notFound();
  return (
    <div className="bg-mist-100">
      <section className="mx-auto max-w-3xl px-4 pb-6 pt-10 sm:px-6 lg:pt-14">
        <Eyebrow>{t('site.shipTopics.hub.eyebrow')}</Eyebrow>
        <h1 className="mt-4 font-display text-3xl font-bold leading-tight text-navy-900 sm:text-5xl">{t('site.shipTopics.hub.title', { country: h.country })}</h1>
        <p className="mt-4 text-base text-charcoal-700">{t('site.shipTopics.hub.intro')}</p>
      </section>
      <div className="mx-auto grid max-w-3xl gap-6 px-4 pb-16 sm:px-6">
        <TopicLinks pages={h.pages} title={t('site.shipTopics.hub.listTitle')} label="product" testId="ship-topic-hub" />
        <p className="text-sm text-muted">{t('site.shipCheck.disclaimer')}</p>
        <p>
          <Link href={`/can-i-ship-this/?country=${h.code}`} className="font-semibold text-navy-800 underline underline-offset-2">{t('site.shipTopics.hub.checkOther')}</Link>
        </p>
      </div>
    </div>
  );
}
