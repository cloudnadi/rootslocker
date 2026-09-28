import { JsonLd } from '@/components/JsonLd';
import Image from 'next/image';
import { Hero } from '@/components/marketing/Hero';
import { LinkButton } from '@/components/ui';
import { CtaBand, HowItWorksSteps, Section, ServiceCards, TrustGrid } from '@/components/marketing/Sections';
import { t } from '@/i18n';
import { organizationJsonLd, pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: t('home.heroTitle'), description: t('home.heroText'), path: '/' });

export default function HomePage() {
  return (
    <>
      <JsonLd data={organizationJsonLd()} />
      <Hero />
      <Section title={t('home.servicesTitle')} intro={t('home.servicesIntro')}>
        <ServiceCards />
      </Section>
      <Section title={t('howItWorks.title')} intro={t('howItWorks.intro')} tone="cream" id="how-it-works">
        <HowItWorksSteps />
      </Section>
      <Section>
        <div className="grid items-center gap-10 overflow-hidden rounded-3xl bg-charcoal-900 p-6 text-ivory-100 sm:p-10 lg:grid-cols-[1.2fr_1fr]">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.25em] text-gold-400">{t('nav.giftHampers')}</p>
            <h2 className="mt-3 font-serif text-3xl font-semibold text-ivory-50 sm:text-4xl">{t('gifts.homeTitle')}</h2>
            <p className="mt-4 max-w-xl text-ivory-300">{t('gifts.homeText')}</p>
            <LinkButton href="/gift-hampers/" variant="gold" className="mt-6 px-7 py-3">{t('gifts.homeCta')}</LinkButton>
          </div>
          <Image src="/campaigns/diwali-2026-hamper.jpg" alt={t('gifts.campaignAlt')} width={1086} height={1448} className="mx-auto h-auto w-full max-w-xs rounded-2xl" />
        </div>
      </Section>
      <Section title={t('home.trustTitle')} tone="dark">
        <TrustGrid />
      </Section>
      <CtaBand />
    </>
  );
}
