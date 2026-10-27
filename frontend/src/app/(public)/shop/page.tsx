import { ShopBrowser } from '@/components/marketing/ShopBrowser';
import { SimplePage } from '@/components/marketing/Sections';
import { t } from '@/i18n';
import { catalogProducts } from '@/lib/catalog';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({ title: t('shop.title'), description: t('shop.intro'), path: '/shop/' });

export default function ShopPage() {
  return (
    <SimplePage title={t('shop.title')} intro={t('shop.intro')}>
      <ShopBrowser catalog={catalogProducts()} />
    </SimplePage>
  );
}
