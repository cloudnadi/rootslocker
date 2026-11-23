import Link from 'next/link';
import { SiteFooter } from '@/components/layout/SiteFooter';
import { SiteHeader } from '@/components/layout/SiteHeader';
import { LinkButton } from '@/components/ui';
import { t } from '@/i18n';
import { DisplayCurrencyProvider } from '@/lib/display-currency';

export const metadata = { title: t('site.notFound.title'), robots: { index: false, follow: true } };

const LINKS = [
  ['/shipping-calculator/', 'site.nav.calculator'],
  ['/plans-pricing/', 'site.nav.plans'],
  ['/faq/', 'nav.faq'],
  ['/contact/', 'site.footer.contact'],
] as const;

/** Branded 404 (the static export writes it to 404.html, which CloudFront serves for unknown paths). */
export default function NotFound() {
  return (
    <DisplayCurrencyProvider>
      <SiteHeader />
      <main id="main" className="mx-auto max-w-3xl px-4 py-20 text-center sm:px-6">
        <p className="text-sm font-bold uppercase tracking-widest text-accent-700">404</p>
        <h1 className="mt-3 font-display text-4xl font-semibold text-navy-900">{t('site.notFound.title')}</h1>
        <p className="mt-4 text-lg text-muted">{t('site.notFound.text')}</p>
        <LinkButton href="/" className="mt-8 px-7 py-3">{t('site.notFound.home')}</LinkButton>
        <ul className="mt-10 flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm">
          {LINKS.map(([href, key]) => (
            <li key={href}>
              <Link className="font-semibold text-navy-800 underline underline-offset-2" href={href}>{t(key)}</Link>
            </li>
          ))}
        </ul>
      </main>
      <SiteFooter />
    </DisplayCurrencyProvider>
  );
}
