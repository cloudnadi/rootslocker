import { DestinationsText } from '@/components/site/DestinationsText';
import Link from 'next/link';
import { JsonLd } from '@/components/JsonLd';
import { CtaBand } from '@/components/marketing/Sections';
import { TopicLinks } from '@/components/ship-check/TopicLinks';
import { Eyebrow, SiteSection } from '@/components/site/Landing';
import { LinkButton } from '@/components/ui';
import { messages, t } from '@/i18n';
import { env } from '@/lib/env';
import { pageMetadata } from '@/lib/seo';
import { cannotShipTopics } from '@/lib/ship-topics';

export const metadata = pageMetadata({ title: t('prohibited.metaTitle'), description: t('prohibited.metaDescription'), path: '/prohibited-items/', absoluteTitle: true });

type Group = { title: string; items: string[] };

export default function ProhibitedItemsPage() {
  const summary = messages<{ title: string; text: string; href: string }[]>('prohibited.summary');
  const never = messages<Group[]>('prohibited.never');
  const conditions = messages<{ item: string; rule: string }[]>('prohibited.conditions');
  const head = messages<string[]>('prohibited.conditionsHead');
  const medicines = messages<string[]>('prohibited.medicines');
  const layers = messages<{ title: string; text: string }[]>('prohibited.layers');
  const faq = messages<{ q: string; a: string }[]>('prohibited.faq');
  const links = messages<{ label: string; href: string }[]>('prohibited.links');
  const cannotShip = cannotShipTopics();

  return (
    <>
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          url: `${env.siteUrl}/prohibited-items/`,
          mainEntity: faq.map((i) => ({ '@type': 'Question', name: i.q, acceptedAnswer: { '@type': 'Answer', text: i.a } })),
        }}
      />

      <section className="bg-mist-100">
        <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:py-16">
          <div className="max-w-3xl">
            <Eyebrow>{t('prohibited.eyebrow')}</Eyebrow>
            <h1 className="mt-4 font-display text-4xl font-semibold leading-tight text-navy-900 sm:text-5xl">{t('prohibited.title')}</h1>
            <p className="mt-5 text-lg text-charcoal-700">{t('prohibited.intro')}</p>
            <p className="mt-3 text-sm text-muted">{t('prohibited.updated')}</p>
            <div className="mt-8 rounded-3xl border border-line bg-white p-6 sm:flex sm:items-center sm:justify-between sm:gap-6" data-testid="prohibited-check">
              <div>
                <h2 className="text-lg font-bold text-navy-900">{t('prohibited.checkTitle')}</h2>
                <p className="mt-1 text-sm text-charcoal-700">{t('prohibited.checkText')}</p>
              </div>
              <LinkButton href="/can-i-ship-this/" variant="accent" className="mt-4 shrink-0 px-6 py-3 sm:mt-0">{t('prohibited.checkCta')}</LinkButton>
            </div>
          </div>
          <ul className="mt-10 grid gap-5 md:grid-cols-3">
            {summary.map((s) => (
              <li key={s.title}>
                <Link href={s.href} className="flex h-full flex-col rounded-2xl border border-line bg-white p-5 transition hover:border-navy-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy-800">
                  <span className="font-bold text-navy-900">{s.title}</span>
                  <span className="mt-2 text-sm text-charcoal-700">{s.text}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <SiteSection id="never-shipped" title={t('prohibited.neverTitle')} intro={t('prohibited.neverIntro')}>
        <div className="grid gap-5 md:grid-cols-2">
          {never.map((g) => (
            <section key={g.title} aria-labelledby={`never-${g.title}`} className="rounded-2xl border border-line bg-white p-6">
              <h3 id={`never-${g.title}`} className="font-bold text-navy-900">{g.title}</h3>
              <ul className="mt-3 space-y-2 text-sm text-charcoal-800">
                {g.items.map((i) => (
                  <li key={i} className="flex gap-2.5">
                    <span aria-hidden="true" className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-earth-clay" />
                    {i}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </SiteSection>

      <SiteSection id="with-conditions" title={t('prohibited.conditionsTitle')} intro={t('prohibited.conditionsIntro')} tone="tint">
        <div className="overflow-x-auto rounded-3xl border border-line bg-white">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">{t('prohibited.conditionsTitle')}</caption>
            <thead className="bg-mist-100 text-xs uppercase tracking-wider text-muted">
              <tr>
                {head.map((h) => <th key={h} scope="col" className="px-4 py-3 sm:px-5">{h}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {conditions.map((c) => (
                <tr key={c.item}>
                  <th scope="row" className="w-2/5 px-4 py-4 align-top font-semibold text-charcoal-900 sm:px-5 sm:w-1/4">{c.item}</th>
                  <td className="px-4 py-4 text-charcoal-800 sm:px-5">{c.rule}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <h3 className="mt-10 font-display text-2xl font-semibold text-navy-900">{t('prohibited.medicinesTitle')}</h3>
        <ul className="mt-4 max-w-3xl space-y-2 text-charcoal-800">
          {medicines.map((m) => (
            <li key={m} className="flex gap-2.5">
              <span aria-hidden="true" className="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent-500" />
              {m}
            </li>
          ))}
        </ul>
      </SiteSection>

      <SiteSection id="by-country" title={t('prohibited.countryTitle')} intro={<DestinationsText template={t('prohibited.countryText')} />}>
        <ol className="grid gap-5 md:grid-cols-3">
          {layers.map((l, i) => (
            <li key={l.title} className="rounded-2xl border border-line bg-white p-5">
              <span className="font-display text-3xl font-semibold text-accent-500" aria-hidden="true">{i + 1}</span>
              <h3 className="mt-2 font-bold text-navy-900">{l.title}</h3>
              <p className="mt-1 text-sm text-charcoal-700">{l.text}</p>
            </li>
          ))}
        </ol>
        <div className="mt-8 max-w-3xl rounded-2xl border-l-4 border-accent-500 bg-white p-5">
          <h3 className="font-bold text-navy-900">{t('prohibited.afterTitle')}</h3>
          <p className="mt-2 text-sm text-charcoal-800">{t('prohibited.afterText')}</p>
        </div>
        {cannotShip.length > 0 && (
          <div className="mt-10 max-w-3xl">
            <TopicLinks pages={cannotShip} title={t('site.shipTopics.links.prohibited')} headingLevel={3} testId="ship-topic-prohibited" />
          </div>
        )}
      </SiteSection>

      <SiteSection id="faq" title={t('prohibited.faqTitle')} tone="tint">
        <div className="max-w-3xl space-y-3">
          {faq.map((i) => (
            <details key={i.q} className="group rounded-2xl border border-line bg-white p-5 open:shadow-card">
              <summary className="cursor-pointer list-none font-semibold text-charcoal-900 marker:hidden [&::-webkit-details-marker]:hidden">
                <span className="flex items-center justify-between gap-4">
                  {i.q}
                  <span className="text-xl text-accent-700 transition group-open:rotate-45 motion-reduce:transition-none" aria-hidden="true">+</span>
                </span>
              </summary>
              <p className="mt-3 leading-relaxed text-muted">{i.a}</p>
            </details>
          ))}
        </div>
        <h3 className="mt-10 text-sm font-bold uppercase tracking-widest text-accent-700">{t('prohibited.linksTitle')}</h3>
        <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-2">
          {links.map((l) => (
            <li key={l.href}><Link href={l.href} className="font-semibold text-navy-800 underline underline-offset-2">{l.label}</Link></li>
          ))}
        </ul>
      </SiteSection>

      <CtaBand />
    </>
  );
}
