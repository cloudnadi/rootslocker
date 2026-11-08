import { CartView } from '@/components/marketing/CartView';
import { SimplePage } from '@/components/marketing/Sections';
import { t } from '@/i18n';
import { pageMetadata } from '@/lib/seo';

export const metadata = { ...pageMetadata({ title: t('shop.cart'), description: t('shop.intro'), path: '/shop/cart/' }), robots: { index: false } };

export default function CartPage() {
  return (
    <SimplePage title={t('shop.cart')}>
      <CartView />
    </SimplePage>
  );
}
