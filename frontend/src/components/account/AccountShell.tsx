'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import type { UserProfile } from '@rootslocker/shared';
import { LogoFull } from '@/components/brand/Logo';
import { Alert, cx } from '@/components/ui';
import { t } from '@/i18n';
import { api, ApiError, prefetchApi, useApi } from '@/lib/api';
import { forgetReferral, rememberedReferral } from '@/lib/referral';
import { ACCOUNT_TITLES, SITE_NAME } from '@/lib/page-title';
import { AuthProvider, useAuth } from '@/lib/auth/AuthProvider';
import { AccountBottomNav } from './AccountBottomNav';

interface MeResponse { profile: UserProfile | null; needsProfile: boolean; rewardsEnabled?: boolean }
const ProfileContext = createContext<{ profile: UserProfile; reload: () => Promise<void> } | null>(null);

export function useProfile() {
  const ctx = useContext(ProfileContext);
  if (!ctx) throw new Error('useProfile must be used within AccountShell');
  return ctx;
}

const NAV = [
  ['/account/', 'dashboard'],
  ['/account/locker/', 'locker'],
  ['/account/shopping-list/', 'shoppingList'],
  ['/account/shopping-requests/', 'shopping'],
  ['/account/quotations/', 'quotations'],
  ['/account/shipments/', 'shipments'],
  ['/account/gifts/', 'gifts'],
  ['/account/payments/', 'payments'],
  ['/account/rewards/', 'rewards'],
  ['/account/notifications/', 'notifications'],
  ['/account/support/', 'support'],
  ['/account/help/', 'help'],
  ['/account/profile/', 'profile'],
] as const;

/** Empty cards in the shape of a page, shown while sign-in and the profile are checked. */
function PageSkeleton() {
  return (
    <div role="status" aria-label={t('common.loading')} className="space-y-6" data-testid="account-skeleton">
      <div className="h-9 w-64 animate-pulse rounded-lg bg-charcoal-900/10" />
      <div className="h-40 animate-pulse rounded-2xl bg-white shadow-card" />
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="h-32 animate-pulse rounded-2xl bg-white shadow-card" />
        <div className="h-32 animate-pulse rounded-2xl bg-white shadow-card" />
      </div>
    </div>
  );
}

function Guarded({ children }: { children: ReactNode }) {
  const { session, loading, signOut } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  // The profile is shown from this tab's last copy at once and refreshed in the background, and the dashboard's data is
  // requested at the same time as the profile instead of after it (BUG-018: two round trips in a row made the
  // dashboard's main content appear 2.8 s after opening on a phone).
  const me = useApi<MeResponse>(session ? '/me' : null, 'customer', { cacheKey: session ? `me.${session.sub}` : undefined });
  // Rewards shows in the menu only while RootsLocker Credit is switched on.
  const nav = NAV.filter(([href]) => href !== '/account/rewards/' || me.data?.rewardsEnabled);
  useEffect(() => {
    if (session && pathname === '/account/') prefetchApi('/me/dashboard');
  }, [session, pathname]);

  // A referral code from a friend's link (remembered on this device) is applied once the customer has a profile. It is
  // forgotten once applied or refused; the customer can still type a code on their Rewards page.
  const profileReady = !!me.data?.profile && !!me.data.rewardsEnabled;
  useEffect(() => {
    if (!profileReady) return;
    const code = rememberedReferral();
    if (!code) return;
    api('/me/referrals', { body: { code } })
      .then(forgetReferral)
      .catch((err: unknown) => {
        if (err instanceof ApiError && err.status < 500) forgetReferral();
      });
  }, [profileReady]);

  // Set while signing out a deactivated account, so the "signed out → sign in" redirect below does not race it.
  const leaving = useRef(false);
  useEffect(() => {
    if (!loading && !session && !leaving.current) router.replace(`/login/?next=${encodeURIComponent(pathname)}`);
  }, [loading, session, router, pathname]);

  // A deactivated account is refused by the API: sign this browser out and explain on the sign-in page.
  const deactivated = me.error instanceof ApiError && me.error.code === 'ACCOUNT_DEACTIVATED';
  useEffect(() => {
    if (!deactivated || leaving.current) return;
    leaving.current = true;
    void signOut().finally(() => router.replace('/login/?deactivated=1'));
  }, [deactivated, signOut, router]);

  // Pages named after a record (a shipment, an item…) set their own title; the rest are named here.
  useEffect(() => {
    const title = ACCOUNT_TITLES[pathname.endsWith('/') ? pathname : `${pathname}/`];
    if (title) document.title = `${title} | ${SITE_NAME}`;
  }, [pathname]);

  const needsProfile = !!me.data && (me.data.needsProfile || !me.data.profile);
  const onOnboarding = pathname.startsWith('/account/onboarding');
  useEffect(() => {
    if (needsProfile && !onOnboarding) router.replace('/account/onboarding/');
  }, [needsProfile, onOnboarding, router]);

  // The frame (header, sidebar, bottom bar) is always drawn at once; only the page itself waits for sign-in and profile.
  const ready = !loading && !!session && !me.loading && !!me.data && !(needsProfile && !onOnboarding);
  const profile = me.data?.profile;
  const isActive = (href: string) => (href === '/account/' ? pathname === '/account/' : pathname.startsWith(href));

  return (
    <div className="min-h-screen bg-mist-50">
      <header className="border-b border-charcoal-900/10 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <Link href="/account/" aria-label="RootsLocker dashboard"><LogoFull className="h-12 w-auto sm:h-14" /></Link>
          <div className="flex items-center gap-3 text-sm max-sm:gap-4">
            <Link href="/plans-pricing/" aria-label={t('site.nav.helpAndPrices')} className="whitespace-nowrap font-semibold text-navy-800 underline-offset-4 hover:underline"><span className="sm:hidden" aria-hidden="true">{t('site.nav.helpShort')}</span><span className="hidden sm:inline">{t('site.nav.helpAndPrices')}</span></Link>
            {profile?.lockerId && <span className="hidden rounded-full bg-navy-800 px-3 py-1 font-mono text-xs font-bold text-accent-300 sm:inline">{profile.lockerId}</span>}
            <button className="whitespace-nowrap font-semibold text-charcoal-700 underline-offset-4 hover:underline" onClick={async () => { await signOut(); router.replace('/'); }}>
              {t('common.signOut')}
            </button>
          </div>
        </div>
        <nav aria-label="Account" className="mx-auto hidden max-w-7xl overflow-x-auto px-2 sm:px-4 md:block lg:hidden">
          <ul className="flex gap-1 pb-2">
            {nav.map(([href, key]) => (
              <li key={href}>
                <Link href={href} aria-current={isActive(href) ? 'page' : undefined} className={cx('block whitespace-nowrap rounded-full px-3 py-1.5 text-sm font-semibold', isActive(href) ? 'bg-navy-800 text-mist-50' : 'text-charcoal-700')}>
                  {t(`account.nav.${key}`)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <div className="mx-auto flex max-w-7xl gap-8 px-4 py-8 pb-28 sm:px-6 md:pb-8">
        <nav aria-label="Account" className="hidden w-56 shrink-0 lg:block">
          <ul className="sticky top-8 space-y-1">
            {nav.map(([href, key]) => (
              <li key={href}>
                <Link href={href} aria-current={isActive(href) ? 'page' : undefined} className={cx('block rounded-xl px-4 py-2.5 text-sm font-semibold', isActive(href) ? 'bg-navy-800 text-mist-50' : 'text-charcoal-700 hover:bg-charcoal-900/5')}>
                  {t(`account.nav.${key}`)}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        <main id="main" className="min-w-0 flex-1">
          {profile?.status === 'SUSPENDED' && <div className="mb-6"><Alert tone="error">This account is suspended. Please contact support.</Alert></div>}
          {deactivated ? (
            <PageSkeleton />
          ) : me.error && !me.data ? (
            <Alert tone="error">{me.error.message}</Alert>
          ) : !ready ? (
            <PageSkeleton />
          ) : profile ? (
            <ProfileContext.Provider value={{ profile, reload: me.reload }}>{children}</ProfileContext.Provider>
          ) : (
            children
          )}
        </main>
      </div>
      <AccountBottomNav rewardsEnabled={!!me.data?.rewardsEnabled} />
    </div>
  );
}

export function AccountShell({ children }: { children: ReactNode }) {
  return (
    <AuthProvider realm="customer">
      <Guarded>{children}</Guarded>
    </AuthProvider>
  );
}
