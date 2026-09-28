'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { Logo } from '@/components/brand/Logo';
import { LinkButton, cx } from '@/components/ui';
import { t } from '@/i18n';

const NAV = [
  ['/', 'nav.home'],
  ['/how-it-works/', 'nav.howItWorks'],
  ['/personal-shopper/', 'nav.personalShopper'],
  ['/india-locker/', 'nav.myLocker'],
  ['/shop/', 'nav.shop'],
  ['/gift-hampers/', 'nav.giftHampers'],
  ['/pricing/', 'nav.pricing'],
  ['/faq/', 'nav.faq'],
  ['/contact/', 'nav.contact'],
] as const;

export function SiteHeader() {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const isActive = (href: string) => (href === '/' ? pathname === '/' : pathname.startsWith(href));
  return (
    <header className="sticky top-0 z-40 border-b border-charcoal-900/10 bg-ivory-50/90 backdrop-blur">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <Link href="/" aria-label="ROOTSLOCKER home" className="shrink-0">
          <Logo />
        </Link>
        <nav aria-label="Main" className="hidden xl:block">
          <ul className="flex items-center gap-1">
            {NAV.slice(1).map(([href, key]) => (
              <li key={href}>
                <Link
                  href={href}
                  aria-current={isActive(href) ? 'page' : undefined}
                  className={cx('rounded-full px-3 py-2 text-sm font-medium hover:bg-charcoal-900/5', isActive(href) ? 'text-gold-700' : 'text-charcoal-800')}
                >
                  {t(key)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className="hidden items-center gap-2 sm:flex">
          <LinkButton href="/login/" variant="ghost">{t('nav.login')}</LinkButton>
          <LinkButton href="/register/" variant="primary">{t('nav.getStarted')}</LinkButton>
        </div>
        <button
          className="rounded-full p-2 xl:hidden"
          aria-expanded={open}
          aria-controls="mobile-nav"
          onClick={() => setOpen((o) => !o)}
        >
          <span className="sr-only">{t('common.menu')}</span>
          <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden="true">
            <path d={open ? 'M6 6l12 12M18 6L6 18' : 'M4 7h16M4 12h16M4 17h16'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      {open && (
        <nav id="mobile-nav" aria-label="Main" className="border-t border-charcoal-900/10 bg-ivory-50 px-4 pb-4 xl:hidden">
          <ul className="flex flex-col py-2">
            {NAV.map(([href, key]) => (
              <li key={href}>
                <Link href={href} onClick={() => setOpen(false)} className="block rounded-lg px-3 py-2.5 font-medium text-charcoal-900 hover:bg-charcoal-900/5">
                  {t(key)}
                </Link>
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <LinkButton href="/login/" variant="secondary" className="flex-1">{t('nav.login')}</LinkButton>
            <LinkButton href="/register/" className="flex-1">{t('nav.getStarted')}</LinkButton>
          </div>
        </nav>
      )}
    </header>
  );
}
