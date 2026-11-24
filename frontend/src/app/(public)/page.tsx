import { JsonLd } from '@/components/JsonLd';
import { DestinationsSection, FaqSection, FinalCtaSection, FromIndiaSection, HeroSection, HowItWorksSection, ProblemSection, WhySection } from '@/components/site/Landing';
import { ServiceGrid } from '@/components/site/ServiceGrid';
import { t } from '@/i18n';
import { organizationJsonLd, pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: t('site.home.metaTitle'), description: t('site.home.metaDescription'), path: '/', absoluteTitle: true });

export default function HomePage() {
  return (
    <>
      <JsonLd data={organizationJsonLd()} />
      <HeroSection />
      <ProblemSection />
      <HowItWorksSection />
      <ServiceGrid />
      <FromIndiaSection />
      <WhySection />
      <DestinationsSection />
      <FaqSection />
      <FinalCtaSection />
    </>
  );
}
