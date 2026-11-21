import { RedirectTo } from '@/components/site/RedirectTo';
import { ShopBrowser } from '@/components/marketing/ShopBrowser';
import { SimplePage } from '@/components/marketing/Sections';
import { t } from '@/i18n';
import { catalogProducts } from '@/lib/catalog';
import { pageMetadata } from '@/lib/seo';

const hasProducts = catalogProducts().length > 0;

export const metadata = hasProducts
  ? pageMetadata({ title: t('shop.title'), description: t('shop.intro'), path: '/shop/' })
  : { ...pageMetadata({ title: t('shop.title'), description: t('shop.intro'), path: '/shop/' }), robots: { index: false, follow: true } };

/**
 * The shop page exists only while the catalogue has products (decided at build time from the
 * catalogue snapshot). With no products, visitors are sent to the Personal Shopper page.
 */
export default function ShopPage() {
  if (!hasProducts) return <RedirectTo href="/personal-shopper/" />;
  return (
    <SimplePage title={t('shop.title')} intro={t('shop.intro')}>
      <ShopBrowser catalog={catalogProducts()} />
    </SimplePage>
  );
}
