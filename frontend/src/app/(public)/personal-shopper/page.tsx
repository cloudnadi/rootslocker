import { PersonalShopperContent } from '@/components/site/PersonalShopperContent';
import { t } from '@/i18n';
import { fillConfig } from '@/lib/config-text';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: t('personalShopperPage.title'), description: fillConfig(t('site.shopper.metaDescription')), path: '/personal-shopper/' });

export default function PersonalShopperPage() {
  return <PersonalShopperContent />;
}
