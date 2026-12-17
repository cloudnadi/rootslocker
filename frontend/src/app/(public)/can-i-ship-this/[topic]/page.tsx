import Link from 'next/link';
import { notFound } from 'next/navigation';
import { JsonLd } from '@/components/JsonLd';
import { NoticeBanner, ResultPanel } from '@/components/ship-check/ShipCheckResult';
import { TopicLinks } from '@/components/ship-check/TopicLinks';
import { Eyebrow } from '@/components/site/Landing';
import { LinkButton } from '@/components/ui';
import { t } from '@/i18n';
import { env } from '@/lib/env';
import { pageMetadata } from '@/lib/seo';
import { topicCopy, topicFaqAnswer, topicVerdictCopy } from '@/lib/ship-topic-copy';
import { formatCheckedDate, logShipTopics, publishedTopic, publishedTopics, shipTopics } from '@/lib/ship-topics';

const FALLBACK_WHATSAPP = '917994972262';

/**
 * One static page per published topic (`<product>-to-<country>`). A topic is published only when every rule it uses
 * is verified (shared/src/ship-check-topics.ts); the rest get no page, no sitemap entry and no link.
 */
export const dynamicParams = false;
// A static export needs at least one page per route, so with nothing published a placeholder renders the 404 page
// ("_" can never be a topic slug).
const NONE = '_';
export function generateStaticParams() {
  logShipTopics();
  const pages = publishedTopics();
  return pages.length ? pages.map((p) => ({ topic: p.topic.slug })) : [{ topic: NONE }];
}

export async function generateMetadata({ params }: { params: Promise<{ topic: string }> }) {
  const page = publishedTopic((await params).topic);
  if (!page) return {};
  return pageMetadata({ title: topicCopy(page.topic).metaTitle, description: topicVerdictCopy(page).metaDescription, path: `/can-i-ship-this/${page.topic.slug}/` });
}

export default async function ShipTopicPage({ params }: { params: Promise<{ topic: string }> }) {
  const page = publishedTopic((await params).topic);
  if (!page) notFound();
  const { topic, result, verdict } = page;
  const copy = topicCopy(topic);
  const sendable = verdict === 'ALLOWED' || verdict === 'LIMITS';
  const instead = topic.instead.map((s) => publishedTopic(s)).filter((p): p is NonNullable<typeof p> => !!p);
  const path = `/can-i-ship-this/${topic.slug}/`;

  return (
    <div className="bg-mist-100">
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          url: `${env.siteUrl}${path}`,
          ...(page.lastChecked ? { dateModified: page.lastChecked } : {}),
          mainEntity: [{ '@type': 'Question', name: copy.h1, acceptedAnswer: { '@type': 'Answer', text: topicFaqAnswer(page) } }],
        }}
      />
      <section className="mx-auto max-w-3xl px-4 pb-6 pt-10 sm:px-6 lg:pt-14">
        <Eyebrow>{t('site.shipTopics.eyebrow')}</Eyebrow>
        <h1 className="mt-4 font-display text-3xl font-bold leading-tight text-navy-900 sm:text-5xl" data-testid="ship-topic-title">{copy.h1}</h1>
        <p className="mt-4 text-lg font-semibold text-navy-900" data-testid="ship-topic-answer">{topicVerdictCopy(page).answer}</p>
        <p className="mt-3 text-base text-charcoal-700">{copy.intro}</p>
        {page.lastChecked && (
          <p className="mt-3 text-sm text-muted" data-testid="ship-topic-checked">
            {t('site.shipTopics.lastChecked', { date: formatCheckedDate(page.lastChecked) })}
          </p>
        )}
      </section>

      <div className="mx-auto grid max-w-3xl gap-6 px-4 pb-16 sm:px-6">
        <NoticeBanner notices={page.notices} />
        <ResultPanel result={result} product={topic.query} category={page.categoryName} whatsappNumber={shipTopics().whatsappNumber ?? FALLBACK_WHATSAPP} />

        {page.quantityLimits.length > 0 && (
          <section className="rounded-2xl border-l-4 border-accent-400 bg-white px-5 py-4" data-testid="ship-topic-quantity">
            <h2 className="font-bold text-navy-900">{t('site.shipTopics.quantityTitle')}</h2>
            <ul className="mt-1 space-y-1 text-sm text-charcoal-900">
              {page.quantityLimits.map((q) => (
                <li key={`${q.ruleType}-${q.value}-${q.unit}`}>{t('site.shipTopics.quantityLine', { group: t(`site.shipCheck.group.${q.ruleType}`), limit: q.value, unit: q.unit })}</li>
              ))}
            </ul>
          </section>
        )}

        {sendable && (
          <section className="rounded-3xl border border-line bg-white p-5 sm:p-7" data-testid="ship-topic-next">
            <h2 className="font-display text-xl font-bold text-navy-900">{t('site.shipTopics.nextTitle')}</h2>
            <p className="mt-2 text-sm text-charcoal-700">{t('site.shipTopics.askToBuyText')}</p>
            <div className="mt-4 flex flex-col gap-3 sm:flex-row">
              <LinkButton href="/personal-shopper/request/" variant="primary" className="px-6 py-3">{t('site.shipTopics.askToBuy')}</LinkButton>
              <LinkButton href={`/shipping-calculator/?country=${topic.destination}`} variant="secondary" className="px-6 py-3">{t('site.shipTopics.calculator', { country: copy.country })}</LinkButton>
            </div>
          </section>
        )}

        {verdict === 'CANNOT_SHIP' && (
          <section className="grid gap-4" data-testid="ship-topic-instead">
            <TopicLinks pages={instead} title={t('site.shipTopics.insteadTitle', { country: copy.country })} label="product" testId="ship-topic-instead-links" />
            <p>
              <Link href="/prohibited-items/" className="font-semibold text-navy-800 underline underline-offset-2">{t('site.shipTopics.prohibitedLink')}</Link>
            </p>
          </section>
        )}

        <form action="/can-i-ship-this/" method="get" className="rounded-3xl border border-line bg-white p-5 shadow-card sm:p-7" data-testid="ship-topic-checker">
          <h2 className="font-display text-xl font-bold text-navy-900">{t('site.shipTopics.checkerTitle')}</h2>
          <p className="mt-2 text-sm text-charcoal-700">{t('site.shipTopics.checkerText', { country: copy.country })}</p>
          <label htmlFor="ship-topic-q" className="mt-4 block text-sm font-semibold text-charcoal-900">{t('site.shipTopics.checkerLabel')}</label>
          <div className="mt-1 flex flex-col gap-3 sm:flex-row">
            <input id="ship-topic-q" name="q" defaultValue={topic.query} maxLength={600} className="w-full rounded-xl border border-line bg-white px-3 py-2.5 text-base text-charcoal-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-600" />
            <input type="hidden" name="country" value={topic.destination} />
            <button type="submit" className="inline-flex shrink-0 items-center justify-center rounded-full bg-navy-800 px-6 py-3 text-sm font-semibold text-mist-50 transition hover:bg-navy-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600">
              {t('site.shipTopics.checkerSubmit')}
            </button>
          </div>
        </form>

        <p>
          <Link href={`/can-i-ship-this/to/${topic.countrySlug}/`} className="font-semibold text-navy-800 underline underline-offset-2" data-testid="ship-topic-hub-link">
            {t('site.shipTopics.hubLink', { country: copy.country })}
          </Link>
        </p>
      </div>
    </div>
  );
}
