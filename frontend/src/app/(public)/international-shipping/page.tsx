import { CtaBand, SimplePage } from '@/components/marketing/Sections';
import { ShippingCalculator } from '@/components/marketing/ShippingCalculator';
import { t } from '@/i18n';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: t('shippingPage.title'), description: t('shippingPage.intro'), path: '/international-shipping/' });

export default function InternationalShippingPage() {
  return (
    <>
      <SimplePage title={t('shippingPage.title')} intro={t('shippingPage.intro')}>
        <ShippingCalculator />
      </SimplePage>
      <CtaBand />
    </>
  );
}
