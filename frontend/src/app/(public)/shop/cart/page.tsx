import { CartView } from '@/components/marketing/CartView';
import { SimplePage } from '@/components/marketing/Sections';
import { t } from '@/i18n';

export const metadata = { title: t('shop.cart'), robots: { index: false } };

export default function CartPage() {
  return (
    <SimplePage title={t('shop.cart')}>
      <CartView />
    </SimplePage>
  );
}
