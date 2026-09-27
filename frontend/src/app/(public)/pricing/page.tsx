import { PricingTable } from '@/components/marketing/PricingTable';
import { CtaBand, SimplePage } from '@/components/marketing/Sections';
import { t } from '@/i18n';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: t('pricing.title'), description: t('pricing.intro'), path: '/pricing/' });

export default function PricingPage() {
  return (
    <>
      <SimplePage title={t('pricing.title')} intro={t('pricing.intro')}>
        <PricingTable />
      </SimplePage>
      <CtaBand />
    </>
  );
}
