import { SiteFooter } from '@/components/layout/SiteFooter';
import { SiteHeader } from '@/components/layout/SiteHeader';
import { catalogProducts } from '@/lib/catalog';
import { DisplayCurrencyProvider } from '@/lib/display-currency';

export default function PublicLayout({ children }: { children: React.ReactNode }) {
  const hasHampers = catalogProducts().some((p) => p.kind === 'HAMPER');
  return (
    <DisplayCurrencyProvider>
      <SiteHeader hasHampers={hasHampers} />
      <main id="main">{children}</main>
      <SiteFooter />
    </DisplayCurrencyProvider>
  );
}
