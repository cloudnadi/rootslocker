import { JsonLd } from '@/components/JsonLd';
import { Hero } from '@/components/marketing/Hero';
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
      <Section title={t('home.trustTitle')} tone="dark">
        <TrustGrid />
      </Section>
      <CtaBand />
    </>
  );
}
