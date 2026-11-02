import { PlansPricing } from '@/components/site/PlansPricing';
import { FinalCtaSection } from '@/components/site/Landing';
import { t } from '@/i18n';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: t('site.plans.metaTitle'), description: t('site.plans.metaDescription'), path: '/plans-pricing/', absoluteTitle: true });

export default function PlansPricingPage() {
  return (
    <>
      <PlansPricing />
      <FinalCtaSection showPlansLink={false} />
    </>
  );
}
