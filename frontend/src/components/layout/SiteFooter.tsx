import Link from 'next/link';
import { Logo } from '@/components/brand/Logo';
import { messages, t } from '@/i18n';

const LEGAL = messages<Record<string, string>>('legal.links');

export function SiteFooter() {
  return (
    <footer className="bg-charcoal-950 text-ivory-200">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-14 sm:px-6 md:grid-cols-4">
        <div>
          <Logo light />
          <p className="mt-4 text-sm text-ivory-300">{t('brand.proposition')}</p>
          <p className="mt-2 font-serif text-sm italic text-gold-300">{t('brand.tagline')}</p>
        </div>
        <nav aria-label={t('footer.services')}>
          <h2 className="text-xs font-bold uppercase tracking-widest text-gold-400">{t('footer.services')}</h2>
          <ul className="mt-4 space-y-2 text-sm">
            <li><Link className="hover:text-white" href="/personal-shopper/">{t('nav.personalShopper')}</Link></li>
            <li><Link className="hover:text-white" href="/india-locker/">{t('services.locker.title')}</Link></li>
            <li><Link className="hover:text-white" href="/international-shipping/">{t('services.consolidation.title')}</Link></li>
            <li><Link className="hover:text-white" href="/shop/">{t('nav.shop')}</Link></li>
            <li><Link className="hover:text-white" href="/gift-hampers/">{t('nav.giftHampers')}</Link></li>
            <li><Link className="hover:text-white" href="/festival-boxes/">{t('nav.festival')}</Link></li>
          </ul>
        </nav>
        <nav aria-label={t('footer.company')}>
          <h2 className="text-xs font-bold uppercase tracking-widest text-gold-400">{t('footer.company')}</h2>
          <ul className="mt-4 space-y-2 text-sm">
            <li><Link className="hover:text-white" href="/how-it-works/">{t('nav.howItWorks')}</Link></li>
            <li><Link className="hover:text-white" href="/pricing/">{t('nav.pricing')}</Link></li>
            <li><Link className="hover:text-white" href="/faq/">{t('nav.faq')}</Link></li>
            <li><Link className="hover:text-white" href="/contact/">{t('nav.contact')}</Link></li>
          </ul>
        </nav>
        <nav aria-label={t('footer.legal')}>
          <h2 className="text-xs font-bold uppercase tracking-widest text-gold-400">{t('footer.legal')}</h2>
          <ul className="mt-4 space-y-2 text-sm">
            {Object.entries(LEGAL).map(([slug, label]) => (
              <li key={slug}><Link className="hover:text-white" href={`/legal/${slug}/`}>{label}</Link></li>
            ))}
          </ul>
        </nav>
      </div>
      <div className="border-t border-white/10 px-4 py-6 text-center text-xs text-ivory-300">{t('footer.rights', { year: new Date().getFullYear() })}</div>
    </footer>
  );
}
