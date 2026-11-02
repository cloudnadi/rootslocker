import Link from 'next/link';
import { BRAND, SUPPORT_CONTACT } from '@rootslocker/shared';
import { Logo } from '@/components/brand/Logo';
import { t } from '@/i18n';
import { contactHref } from '@/lib/site';

const PAGES = [
  ['/', 'site.nav.home'],
  ['/plans-pricing/', 'site.nav.plans'],
  ['/shipping-calculator/', 'site.nav.calculator'],
  ['/can-i-ship-this/', 'site.nav.shipCheck'],
  ['/prohibited-items/', 'site.nav.prohibited'],
  ['/#how-it-works', 'site.nav.howItWorks'],
] as const;

const POLICIES = ['shipping-policy', 'privacy', 'terms', 'restricted-products', 'customs-duties', 'refund-policy'] as const;

const MORE = [
  ['/personal-shopper/', 'nav.personalShopper'],
  ['/india-locker/', 'nav.myLocker'],
  ['/gift-hampers/', 'nav.giftHampers'],
  ['/faq/', 'nav.faq'],
] as const;

const linkCls = 'text-mist-200 hover:text-white hover:underline';
const headingCls = 'text-xs font-bold uppercase tracking-widest text-accent-300';

export function SiteFooter() {
  return (
    <footer className="bg-navy-900 text-mist-200">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:px-6 md:grid-cols-2 lg:grid-cols-5">
        <div className="lg:col-span-2">
          <Logo light />
          <p className="mt-5 font-display text-lg italic text-accent-300">{BRAND.tagline}</p>
          <p className="mt-2 text-sm text-mist-200">{BRAND.descriptor}</p>
          <p className="mt-6 text-sm">
            <span className="font-semibold text-mist-50">{t('site.footer.contact')}: </span>
            <Link className={linkCls} href={contactHref()}>{t('site.quote.contactFallback')}</Link>
          </p>
          <p className="mt-1 text-sm text-mist-200">{SUPPORT_CONTACT.email}</p>
        </div>
        <nav aria-label={t('site.footer.pages')}>
          <h2 className={headingCls}>{t('site.footer.pages')}</h2>
          <ul className="mt-4 space-y-2 text-sm">
            {PAGES.map(([href, key]) => (
              <li key={href}><Link className={linkCls} href={href}>{t(key)}</Link></li>
            ))}
          </ul>
        </nav>
        <nav aria-label={t('site.footer.policies')}>
          <h2 className={headingCls}>{t('site.footer.policies')}</h2>
          <ul className="mt-4 space-y-2 text-sm">
            {POLICIES.map((slug) => (
              <li key={slug}><Link className={linkCls} href={`/legal/${slug}/`}>{t(`legal.links.${slug}`)}</Link></li>
            ))}
          </ul>
        </nav>
        <nav aria-label={t('site.footer.services')}>
          <h2 className={headingCls}>{t('site.footer.services')}</h2>
          <ul className="mt-4 space-y-2 text-sm">
            {MORE.map(([href, key]) => (
              <li key={href}><Link className={linkCls} href={href}>{t(key)}</Link></li>
            ))}
          </ul>
        </nav>
      </div>
      <div className="border-t border-white/10 px-4 py-6 text-center text-xs text-mist-300">
        {t('site.footer.rights', { year: new Date().getFullYear(), legalName: BRAND.legalName })}
      </div>
    </footer>
  );
}
