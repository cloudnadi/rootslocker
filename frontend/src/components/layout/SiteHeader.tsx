'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Logo, LogoFull } from '@/components/brand/Logo';
import { LinkButton, cx } from '@/components/ui';
import { t } from '@/i18n';
import { track } from '@/lib/analytics';
import { useCustomerSession } from '@/lib/auth/useCustomerSession';
import { usePublicConfig } from '@/lib/public-config';
import { SERVICE_HREF } from '@/lib/site';
import { CurrencySwitcher } from './CurrencySwitcher';
import { NavDropdown, type NavItem } from './NavDropdown';

const TOP_LINKS = [
  ['/plans-pricing/', 'site.nav.prices'],
  ['/shipping-calculator/', 'site.nav.calculatorShort'],
  ['/can-i-ship-this/', 'site.nav.checkItem'],
] as const;

/**
 * The public header. `hasHampers` says whether the build-time catalogue has ready-made hampers; the Gift hampers link
 * is hidden when it has none and the gifting service is switched off (nothing to buy and nothing to request).
 */
export function SiteHeader({ hasHampers = true }: { hasHampers?: boolean }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const session = useCustomerSession();
  const { config } = usePublicConfig();
  const toggle = useRef<HTMLButtonElement>(null);
  const isActive = (href: string) => pathname.startsWith(href);

  const showHampers = hasHampers || config.serviceAvailability.GIFTING !== 'DISABLED';
  const services: NavItem[] = [
    { href: SERVICE_HREF.PERSONAL_SHOPPING, label: t('site.nav.servicesBuy') },
    { href: SERVICE_HREF.PARCEL_FORWARDING, label: t('site.nav.servicesShip') },
    { href: SERVICE_HREF.CONCIERGE, label: t('site.nav.servicesSourcing') },
    ...(showHampers ? [{ href: SERVICE_HREF.GIFTING, label: t('site.nav.servicesHampers') }] : []),
  ];
  const help: NavItem[] = [
    { href: '/how-it-works/', label: t('site.nav.helpHow') },
    { href: '/faq/', label: t('site.nav.helpFaq') },
    { href: '/track/', label: t('site.nav.helpTrack') },
    { href: '/legal/customs-duties/', label: t('site.nav.helpCustoms') },
    { href: '/contact/', label: t('site.nav.helpContact') },
    { href: '/about/', label: t('site.nav.helpAbout') },
  ];
  // A link with a query (Services → Hard-to-find items → /contact/?topic=sourcing) does not mark its group active,
  // otherwise /contact/ would underline both Services and Help.
  const groupActive = (items: NavItem[]) => items.some((i) => !i.href.includes('?') && isActive(i.href));
  const accountLabel = session.lockerId ? t('site.nav.accountWithId', { lockerId: session.lockerId }) : t('site.nav.myAccount');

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

  const linkCls = 'whitespace-nowrap rounded-full px-1.5 py-2 text-sm font-medium xl:px-2.5 hover:bg-navy-800/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy-800';

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-mist-100/95 backdrop-blur">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-4 py-3 sm:px-6 xl:gap-4 max-xl:lg:px-3">
        <Link href="/" aria-label="RootsLocker home" className="shrink-0">
          <LogoFull className="hidden h-14 w-auto lg:block" />
          <Logo className="lg:hidden" />
        </Link>
        <nav aria-label={t('site.nav.mainLabel')} className="hidden lg:block">
          <ul className="flex items-center gap-0 xl:gap-1">
            <NavDropdown label={t('site.nav.services')} items={services} active={groupActive(services)} />
            {TOP_LINKS.map(([href, key]) => (
              <li key={href}>
                <Link href={href} aria-current={isActive(href) ? 'page' : undefined} className={cx(linkCls, isActive(href) ? 'text-navy-800 underline decoration-accent-500 decoration-2 underline-offset-8' : 'text-charcoal-800')}>
                  {t(key)}
                </Link>
              </li>
            ))}
            <NavDropdown label={t('site.nav.help')} items={help} active={groupActive(help)} />
          </ul>
        </nav>
        <div className={cx('hidden items-center gap-1 xl:gap-2 lg:flex', session.state === 'loading' && 'invisible')} data-testid="header-actions" data-session={session.state}>
          <CurrencySwitcher />
          {session.state === 'in' ? (
            <>
              <LinkButton href="/account/" variant="accent" className="whitespace-nowrap max-xl:px-3.5 max-xl:text-[13px]">{accountLabel}</LinkButton>
              <button type="button" onClick={() => void session.signOut()} className="rounded-full px-4 py-2 text-sm font-semibold text-navy-900 hover:bg-navy-800/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy-800">
                {t('common.signOut')}
              </button>
            </>
          ) : (
            <>
              <LinkButton href="/login/" variant="ghost" className="whitespace-nowrap max-xl:px-3">{t('site.nav.signIn')}</LinkButton>
              <span onClickCapture={() => track('locker_cta_click', { location: 'header' })}>
                <LinkButton href="/register/" variant="accent" className="whitespace-nowrap max-xl:px-3.5 max-xl:text-[13px]">{t('site.nav.getAddress')}</LinkButton>
              </span>
            </>
          )}
        </div>
        <button
          ref={toggle}
          type="button"
          className="rounded-full p-2 text-navy-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-navy-800 lg:hidden"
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
        <nav id="mobile-nav" aria-label={t('site.nav.mainLabel')} className="max-h-[calc(100vh-4rem)] overflow-y-auto border-t border-line bg-mist-100 px-4 pb-5 lg:hidden">
          <MobileGroup title={t('site.nav.services')} items={services} isActive={isActive} />
          <ul className="flex flex-col py-1">
            {TOP_LINKS.map(([href, key]) => (
              <li key={href}>
                <Link href={href} aria-current={isActive(href) ? 'page' : undefined} className="block rounded-lg px-3 py-3 font-medium text-charcoal-900 hover:bg-navy-800/5">
                  {t(key)}
                </Link>
              </li>
            ))}
          </ul>
          <MobileGroup title={t('site.nav.help')} items={help} isActive={isActive} />
          <div className="flex items-center gap-3 px-3 py-3">
            <span className="text-sm font-medium text-charcoal-800">{t('site.currency.label')}</span>
            <CurrencySwitcher />
          </div>
          <div className="flex flex-col gap-2 sm:flex-row" data-session={session.state}>
            {session.state === 'in' ? (
              <>
                <LinkButton href="/account/" variant="accent" className="flex-1 py-3">{accountLabel}</LinkButton>
                <button type="button" onClick={() => void session.signOut()} className="flex-1 rounded-full border border-navy-800 px-5 py-3 text-sm font-semibold text-navy-800 hover:bg-navy-800/5">
                  {t('common.signOut')}
                </button>
              </>
            ) : (
              <>
                <LinkButton href="/register/" variant="accent" className="flex-1 py-3">{t('site.nav.getAddress')}</LinkButton>
                <LinkButton href="/login/" variant="secondary" className="flex-1 py-3">{t('site.nav.signIn')}</LinkButton>
              </>
            )}
          </div>
        </nav>
      )}
    </header>
  );
}

function MobileGroup({ title, items, isActive }: { title: string; items: NavItem[]; isActive: (href: string) => boolean }) {
  return (
    <div className="py-1">
      <p className="px-3 pb-1 pt-3 text-xs font-bold uppercase tracking-widest text-accent-700">{title}</p>
      <ul className="flex flex-col">
        {items.map((i) => (
          <li key={i.href}>
            <Link href={i.href} aria-current={isActive(i.href.split('?')[0]!) ? 'page' : undefined} className="block rounded-lg px-3 py-3 font-medium text-charcoal-900 hover:bg-navy-800/5">
              {i.label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
