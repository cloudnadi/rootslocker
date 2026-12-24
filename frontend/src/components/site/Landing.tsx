import Image from 'next/image';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { JsonLd } from '@/components/JsonLd';
import { LinkButton } from '@/components/ui';
import { messages, t } from '@/i18n';
import { fillConfig } from '@/lib/config-text';
import { siteConfig } from '@/lib/site';
import { ConfigText } from './ConfigText';
import { DestinationTiles } from './DestinationTiles';
import { LockerCta } from './LockerCta';
import { ParcelIllustration } from './ParcelIllustration';

// Server component: local class joiner (the ui module's cx is client-only).
const cx = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(' ');

/** Shared section wrapper for the core website pages. */
export function SiteSection({
  id,
  title,
  intro,
  tone = 'light',
  children,
  headingLevel = 2,
}: {
  id?: string;
  title?: string;
  intro?: ReactNode;
  tone?: 'light' | 'tint' | 'dark';
  children: ReactNode;
  headingLevel?: 1 | 2;
}) {
  const H = headingLevel === 1 ? 'h1' : 'h2';
  const dark = tone === 'dark';
  return (
    <section id={id} aria-labelledby={id && title ? `${id}-title` : undefined} className={cx(tone === 'dark' ? 'bg-navy-900 text-mist-100' : tone === 'tint' ? 'bg-mist-200' : 'bg-mist-100', 'scroll-mt-20')}>
      <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:py-24">
        {title && (
          <H id={id ? `${id}-title` : undefined} className={cx('max-w-3xl font-display text-3xl font-semibold leading-tight sm:text-4xl', dark ? 'text-mist-50' : 'text-navy-900')}>
            {title}
          </H>
        )}
        {intro && <p className={cx('mt-4 max-w-2xl text-lg', dark ? 'text-mist-200' : 'text-muted')}>{intro}</p>}
        <div className={title || intro ? 'mt-10 lg:mt-12' : ''}>{children}</div>
      </div>
    </section>
  );
}

export function Eyebrow({ children, dark = false }: { children: ReactNode; dark?: boolean }) {
  return <p className={cx('text-xs font-bold uppercase tracking-[0.22em]', dark ? 'text-accent-300' : 'text-accent-700')}>{children}</p>;
}

/** A. Hero */
export function HeroSection() {
  const reassurance = messages<string[]>('site.home.reassurance');
  return (
    <section className="bg-mist-100">
      <div className="mx-auto grid max-w-7xl items-center gap-12 px-4 pb-16 pt-12 sm:px-6 lg:grid-cols-[1.05fr_1fr] lg:pb-24 lg:pt-20">
        <div>
          <Eyebrow>{t('site.home.eyebrow')}</Eyebrow>
          <h1 className="mt-5 font-display text-4xl font-semibold leading-[1.1] text-navy-900 sm:text-5xl lg:text-[3.4rem]">{t('site.home.heroTitle')}</h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed text-muted">{t('site.home.heroText')}</p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <LinkButton href="/shipping-calculator/" className="px-7 py-3.5 text-base">{t('site.home.heroPrimary')}</LinkButton>
            <LockerCta variant="accent" className="px-7 py-3.5 text-base" label={t('site.home.heroLocker')} signedInLabel={t('site.home.heroLockerSignedIn')} />
          </div>
          <p className="mt-4 text-sm">
            <Link href="/plans-pricing/" className="font-semibold text-navy-800 underline underline-offset-2">{t('site.home.heroSecondary')}</Link>
          </p>
          <p className="mt-6 text-sm text-muted">
            {reassurance.map((r, i) => (
              <span key={r}>
                {i > 0 && <span aria-hidden="true" className="mx-2 text-accent-500">·</span>}
                {r}
              </span>
            ))}
          </p>
        </div>
        <div className="mx-auto w-full max-w-xl">
          {siteConfig.heroImage ? (
            <Image src={siteConfig.heroImage} alt={t('site.home.heroImageAlt')} width={1120} height={920} priority className="h-auto w-full rounded-[2rem] object-cover" />
          ) : (
            <ParcelIllustration title={t('site.home.heroImageAlt')} />
          )}
        </div>
      </div>
    </section>
  );
}

/** B. The problem we solve */
export function ProblemSection() {
  const items = messages<{ problem: string; help: string }[]>('site.home.problems');
  return (
    <SiteSection id="problem" title={t('site.home.problemTitle')} tone="tint">
      <ul className="grid gap-5 md:grid-cols-2">
        {items.map((i) => (
          <li key={i.problem} className="rounded-3xl border border-line bg-mist-50 p-6 sm:p-7">
            <h3 className="text-lg font-bold text-charcoal-900">{i.problem}</h3>
            <p className="mt-3 flex gap-3 text-muted">
              <span aria-hidden="true" className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-accent-500" />
              {i.help}
            </p>
          </li>
        ))}
      </ul>
    </SiteSection>
  );
}

/** For people in India sending to family and friends abroad (the service works in that direction too). */
export function FromIndiaSection() {
  const points = messages<string[]>('site.home.fromIndiaPoints');
  return (
    <SiteSection id="from-india" title={t('site.home.fromIndiaTitle')} intro={t('site.home.fromIndiaText')} tone="tint">
      <ul className="grid gap-4 md:grid-cols-3">
        {points.map((p) => (
          <li key={p} className="flex gap-3 rounded-2xl border border-line bg-mist-50 p-5 text-sm text-charcoal-800">
            <span aria-hidden="true" className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-accent-500" />
            {p}
          </li>
        ))}
      </ul>
      <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
        <LockerCta className="px-7 py-3" label={t('site.home.fromIndiaCta')} signedInLabel={t('site.home.fromIndiaCtaSignedIn')} />
        <LinkButton href="/gift-hampers/" variant="secondary" className="px-7 py-3">{t('site.home.fromIndiaHampers')}</LinkButton>
        <Link href="/can-i-ship-this/" className="text-sm font-semibold text-navy-800 underline underline-offset-2">{t('site.home.fromIndiaCheck')}</Link>
      </div>
    </SiteSection>
  );
}

/** C. How it works */
/** `asPage`: used as the /how-it-works/ page, so the section title is the page's h1. */
export function HowItWorksSection({ asPage = false }: { asPage?: boolean } = {}) {
  const steps = messages<{ title: string; text: string }[]>('site.home.steps');
  return (
    <SiteSection id="how-it-works" title={asPage ? t('howItWorks.title') : t('site.home.howTitle')} intro={t('site.home.howIntro')} headingLevel={asPage ? 1 : 2}>
      <ol className="grid gap-5 md:grid-cols-2 lg:grid-cols-4">
        {steps.map((s, i) => (
          <li key={s.title} className="relative rounded-3xl border border-line bg-white p-6">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-navy-800 font-display text-lg font-semibold text-mist-50" aria-hidden="true">
              {i + 1}
            </span>
            <h3 className="mt-5 font-bold text-charcoal-900">
              <span className="sr-only">Step {i + 1}: </span>
              {s.title}
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-muted">{s.text}</p>
          </li>
        ))}
      </ol>
      <div className="mt-10">
        <LinkButton href="/shipping-calculator/" className="px-7 py-3">{t('site.home.stepsCta')}</LinkButton>
      </div>
    </SiteSection>
  );
}

/** E. Why RootsLocker */
export function WhySection() {
  const items = messages<{ title: string; text: string }[]>('site.home.why');
  return (
    <SiteSection id="why" title={t('site.home.whyTitle')} tone="dark">
      <ul className="grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((i) => (
          <li key={i.title} className="border-t border-accent-500/60 pt-5">
            <h3 className="font-bold text-mist-50">{i.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-mist-200">{i.text}</p>
          </li>
        ))}
      </ul>
    </SiteSection>
  );
}

/** F. Shipping destinations (driven by the shared destinations configuration). */
export function DestinationsSection() {
  return (
    <SiteSection id="destinations" title={t('site.home.destinationsTitle')} intro={t('site.home.destinationsIntro')} tone="tint">
      <DestinationTiles />
    </SiteSection>
  );
}

/** G. FAQ (with FAQPage structured data). */
export function FaqSection() {
  const items = messages<{ q: string; a: string }[]>('site.home.faq');
  return (
    <SiteSection id="faq" title={t('site.home.faqTitle')}>
      <JsonLd
        data={{
          '@context': 'https://schema.org',
          '@type': 'FAQPage',
          mainEntity: items.map((i) => ({ '@type': 'Question', name: i.q, acceptedAnswer: { '@type': 'Answer', text: fillConfig(i.a) } })),
        }}
      />
      <div className="max-w-3xl space-y-3">
        {items.map((i) => (
          <details key={i.q} className="group rounded-2xl border border-line bg-white p-5 open:shadow-card">
            <summary className="cursor-pointer list-none font-semibold text-charcoal-900 marker:hidden [&::-webkit-details-marker]:hidden">
              <span className="flex items-center justify-between gap-4">
                {i.q}
                <span className="text-xl text-accent-700 transition group-open:rotate-45 motion-reduce:transition-none" aria-hidden="true">+</span>
              </span>
            </summary>
            <p className="mt-3 leading-relaxed text-muted"><ConfigText template={i.a} /></p>
          </details>
        ))}
      </div>
    </SiteSection>
  );
}

/** H. Final conversion section */
export function FinalCtaSection({ showPlansLink = true }: { showPlansLink?: boolean }) {
  return (
    <section className="bg-navy-800">
      <div className="mx-auto flex max-w-7xl flex-col gap-8 px-4 py-16 sm:px-6 lg:flex-row lg:items-center lg:justify-between lg:py-20">
        <div className="max-w-2xl">
          <h2 className="font-display text-3xl font-semibold text-mist-50 sm:text-4xl">{t('site.home.finalTitle')}</h2>
          <p className="mt-4 text-lg text-mist-200">{t('site.home.finalText')}</p>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <LinkButton href="/shipping-calculator/" variant="accent" className="px-7 py-3.5 text-base">{t('site.home.finalPrimary')}</LinkButton>
          {showPlansLink && (
            <Link href="/plans-pricing/" className="px-2 py-3 text-center font-semibold text-mist-50 underline decoration-accent-400 underline-offset-4 hover:text-white">
              {t('site.home.finalSecondary')}
            </Link>
          )}
        </div>
      </div>
    </section>
  );
}

