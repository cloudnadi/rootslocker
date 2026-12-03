'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import { cx } from '@/components/ui';
import { t } from '@/i18n';
import { usePublishHeight } from '@/lib/floating-ui';

/** The four sections on the bar; everything else is under "More". */
export const MAIN_TABS = [
  ['/account/', 'home', 'M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z'],
  ['/account/locker/', 'locker', 'M4 7l8-4 8 4v10l-8 4-8-4zM4 7l8 4 8-4M12 11v10'],
  ['/account/shipments/', 'shipments', 'M3 7h11v9H3zM14 10h4l3 3v3h-7zM7 19a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3zM17 19a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3z'],
  ['/account/shopping-requests/', 'requests', 'M6 3h12l2 5H4zM4 8v12h16V8M9 12h6'],
] as const;

export const MORE_LINKS = [
  ['/account/shopping-list/', 'shoppingList'],
  ['/account/quotations/', 'quotations'],
  ['/account/gifts/', 'gifts'],
  ['/account/payments/', 'payments'],
  ['/account/rewards/', 'rewards'],
  ['/account/notifications/', 'notifications'],
  ['/account/support/', 'support'],
  ['/account/help/', 'help'],
  ['/account/profile/', 'profile'],
] as const;

const isIn = (pathname: string, href: string) => (href === '/account/' ? pathname === '/account/' : pathname.startsWith(href));

/**
 * Bottom navigation for phones (under 768 px): Home, Locker, Shipments, Requests and More. "More" opens a
 * panel with the remaining sections; Escape, a click outside or choosing a link closes it.
 */
export function AccountBottomNav({ rewardsEnabled = false }: { rewardsEnabled?: boolean }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLElement>(null);
  usePublishHeight(bar, '--rl-tabbar');
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  // Rewards shows only while RootsLocker Credit is switched on.
  const more = MORE_LINKS.filter(([href]) => href !== '/account/rewards/' || rewardsEnabled);
  const moreActive = more.some(([href]) => isIn(pathname, href));

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLAnchorElement>('[data-more-item]')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    const onPointer = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open]);

  const item = 'flex min-h-[3.5rem] flex-1 flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-navy-800';
  return (
    <div ref={root} className="md:hidden" data-testid="account-bottom-nav">
      {open && (
        <ul id={panelId} aria-label={t('account.nav.moreLabel')} className="fixed bottom-16 right-2 z-40 w-64 rounded-2xl border border-charcoal-900/10 bg-white p-2 shadow-card">
          {more.map(([href, key]) => (
            <li key={href}>
              <Link data-more-item href={href} aria-current={isIn(pathname, href) ? 'page' : undefined} className={cx('block rounded-xl px-3 py-3 text-sm font-semibold', isIn(pathname, href) ? 'bg-navy-800 text-mist-50' : 'text-charcoal-900 hover:bg-navy-800/5')}>
                {t(`account.nav.${key}`)}
              </Link>
            </li>
          ))}
        </ul>
      )}
      <nav ref={bar} aria-label={t('account.nav.mobileLabel')} className="fixed inset-x-0 bottom-0 z-40 border-t border-charcoal-900/10 bg-white pb-[env(safe-area-inset-bottom)]">
        <ul className="mx-auto flex max-w-xl">
          {MAIN_TABS.map(([href, key, icon]) => (
            <li key={href} className="flex flex-1">
              <Link href={href} aria-current={isIn(pathname, href) ? 'page' : undefined} className={cx(item, isIn(pathname, href) ? 'text-navy-800' : 'text-charcoal-700')}>
                <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={isIn(pathname, href) ? 2.4 : 1.8} strokeLinecap="round" strokeLinejoin="round"><path d={icon} /></svg>
                {t(`account.nav.${key}`)}
              </Link>
            </li>
          ))}
          <li className="flex flex-1">
            <button ref={button} type="button" aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={() => setOpen((o) => !o)} className={cx(item, 'w-full', moreActive || open ? 'text-navy-800' : 'text-charcoal-700')}>
              <svg viewBox="0 0 24 24" className="h-6 w-6" aria-hidden="true" fill="currentColor"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
              {t('account.nav.more')}
            </button>
          </li>
        </ul>
      </nav>
    </div>
  );
}
