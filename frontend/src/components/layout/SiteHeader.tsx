'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Logo } from '@/components/brand/Logo';
import { LinkButton, cx } from '@/components/ui';
import { t } from '@/i18n';
import { track } from '@/lib/analytics';
import { useCustomerSession } from '@/lib/auth/useCustomerSession';

const NAV = [
  ['/', 'site.nav.home'],
  ['/plans-pricing/', 'site.nav.plans'],
  ['/shipping-calculator/', 'site.nav.calculator'],
  ['/can-i-ship-this/', 'site.nav.shipCheck'],
  ['/#how-it-works', 'site.nav.howItWorks'],
] as const;

export function SiteHeader() {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const session = useCustomerSession();
  const toggle = useRef<HTMLButtonElement>(null);
  const isActive = (href: string) => (href === '/' ? pathname === '/' : !href.includes('#') && pathname.startsWith(href));

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        toggle.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-mist-100/95 backdrop-blur">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <Link href="/" aria-label="RootsLocker home" className="shrink-0">
          <Logo />
        </Link>
        <nav aria-label="Main" className="hidden xl:block">
          <ul className="flex items-center gap-1">
            {NAV.map(([href, key]) => (
              <li key={href}>
                <Link
                  href={href}
                  aria-current={isActive(href) ? 'page' : undefined}
                  className={cx(
                    'whitespace-nowrap rounded-full px-2.5 py-2 text-sm font-medium hover:bg-navy-800/5',
                    isActive(href) ? 'text-navy-800 underline decoration-accent-500 decoration-2 underline-offset-8' : 'text-charcoal-800',
                  )}
                >
                  {t(key)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <div className={cx('hidden items-center gap-2 xl:flex', session.state === 'loading' && 'invisible')} data-testid="header-actions" data-session={session.state}>
          {session.state === 'in' ? (
            <>
              <button type="button" onClick={() => void session.signOut()} className="rounded-full px-4 py-2 text-sm font-semibold text-navy-900 hover:bg-navy-800/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy-800">
                {t('common.signOut')}
              </button>
              <LinkButton href="/account/" variant="accent" className="whitespace-nowrap">{t('site.nav.myAccount')}</LinkButton>
            </>
          ) : (
            <>
              <LinkButton href="/login/" variant="ghost" className="whitespace-nowrap">{t('site.nav.signIn')}</LinkButton>
              <span onClickCapture={() => track('locker_cta_click', { location: 'header' })}>
                <LinkButton href="/register/" variant="accent" className="whitespace-nowrap">{t('site.nav.createLocker')}</LinkButton>
              </span>
            </>
          )}
          <span onClickCapture={() => track('quote_cta_click', { location: 'header' })}>
            <LinkButton href="/shipping-calculator/" className="whitespace-nowrap">{t('site.nav.quoteCta')}</LinkButton>
          </span>
        </div>
        <button
          ref={toggle}
          type="button"
          className="rounded-full p-2 text-navy-900 xl:hidden"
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
        <nav id="mobile-nav" aria-label="Main" className="border-t border-line bg-mist-100 px-4 pb-5 xl:hidden">
          <ul className="flex flex-col py-2">
            {NAV.map(([href, key]) => (
              <li key={href}>
                <Link
                  href={href}
                  onClick={() => setOpen(false)}
                  aria-current={isActive(href) ? 'page' : undefined}
                  className="block rounded-lg px-3 py-3 font-medium text-charcoal-900 hover:bg-navy-800/5"
                >
                  {t(key)}
                </Link>
              </li>
            ))}
          </ul>
          <div className="flex flex-col gap-2 sm:flex-row" data-session={session.state}>
            {session.state === 'in' ? (
              <>
                <LinkButton href="/account/" variant="accent" className="flex-1 py-3">{t('site.nav.myAccount')}</LinkButton>
                <LinkButton href="/shipping-calculator/" variant="secondary" className="flex-1 py-3">{t('site.nav.quoteCta')}</LinkButton>
                <button type="button" onClick={() => void session.signOut()} className="flex-1 rounded-full border border-navy-800 px-5 py-3 text-sm font-semibold text-navy-800 hover:bg-navy-800/5">
                  {t('common.signOut')}
                </button>
              </>
            ) : (
              <>
                <LinkButton href="/register/" variant="accent" className="flex-1 py-3">{t('site.nav.createLocker')}</LinkButton>
                <LinkButton href="/shipping-calculator/" variant="secondary" className="flex-1 py-3">{t('site.nav.quoteCta')}</LinkButton>
                <LinkButton href="/login/" variant="secondary" className="flex-1 py-3">{t('site.nav.signIn')}</LinkButton>
              </>
            )}
          </div>
        </nav>
      )}
    </header>
  );
}
