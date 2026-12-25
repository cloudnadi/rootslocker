'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Permission } from '@rootslocker/shared';
import { LogoMark } from '@/components/brand/Logo';
import { Alert, Badge, Loading, cx } from '@/components/ui';
import { t } from '@/i18n';
import { useApi } from '@/lib/api';
import { buildInfo, buildLabel } from '@/lib/build-info';
import { AuthProvider, useAuth } from '@/lib/auth/AuthProvider';

interface AdminMe { userId: string; email: string; roles: string[]; permissions: Permission[] }
const AdminContext = createContext<AdminMe | null>(null);

export function useAdmin() {
  const ctx = useContext(AdminContext);
  if (!ctx) throw new Error('useAdmin must be used inside AdminShell');
  return { ...ctx, can: (p: Permission) => ctx.permissions.includes(p) };
}

type NavItem = [href: string, key: string, permission: Permission | Permission[]];
interface NavGroup { key: string; items: NavItem[] }

/**
 * Navigation is filtered by permission for usability only — the admin API enforces RBAC.
 * Dashboard sits on its own; everything else is grouped into collapsible sections, and a
 * section with no item the signed-in staff member may open is not shown at all.
 */
const DASHBOARD: NavItem = ['/admin/', 'dashboard', 'dashboard:read'];
const NAV_GROUPS: NavGroup[] = [
  { key: 'operations', items: [
    ['/admin/lockers/', 'lockers', 'lockers:read'],
    ['/admin/lockers/receive/', 'receive', 'lockers:write'],
    ['/admin/packages/new/', 'packageNew', 'packages:create_on_behalf'],
    ['/admin/shipments/', 'shipments', 'shipments:read'],
    ['/admin/shipments/new/', 'shipmentNew', 'shipments:create_on_behalf'],
    ['/admin/shipping-calculator/', 'shippingCalculator', 'calculator:use'],
    ['/admin/gifts/', 'gifts', 'shipments:read'],
  ] },
  { key: 'customers', items: [
    ['/admin/customers/', 'customers', 'customers:read'],
    ['/admin/identity/', 'identity', 'identity:review'],
    ['/admin/support/', 'support', 'support:read'],
    ['/admin/shopping-requests/', 'shopping', 'shopping:read'],
    ['/admin/shopping-requests/new/', 'shoppingNew', 'shopping:create_on_behalf'],
    ['/admin/quotations/', 'quotations', 'quotations:write'],
  ] },
  { key: 'finance', items: [
    ['/admin/payments/', 'payments', 'payments:read'],
    ['/admin/invoices/', 'invoices', 'payments:read'],
    ['/admin/walk-in-quotes/', 'walkInQuotes', ['invoices:create_walk_in', 'payments:read']],
    ['/admin/expenses/', 'expenses', ['expenses:write', 'expenses:view']],
    ['/admin/overheads/', 'overheads', ['overheads:write', 'overheads:view']],
    ['/admin/claims/', 'claims', ['claims:submit', 'claims:view']],
    ['/admin/payroll/', 'payroll', 'payroll:view'],
    ['/admin/costing/', 'costing', 'expenses:view'],
    ['/admin/profit-loss/', 'profitLoss', 'reports:finance'],
    ['/admin/month-end/', 'monthEnd', 'reports:finance'],
  ] },
  { key: 'marketing', items: [
    ['/admin/offers/', 'offers', 'offers:read'],
    ['/admin/welcome-offer/', 'welcomeOffer', 'offers:read'],
    ['/admin/new-year-offer/', 'newYearOffer', 'offers:read'],
    ['/admin/rewards/', 'rewards', 'rewards:read'],
    ['/admin/products/', 'products', 'catalog:write'],
    ['/admin/content/', 'content', 'content:write'],
  ] },
  { key: 'settings', items: [
    ['/admin/ship-check/', 'shipCheck', 'shipcheck:manage'],
    ['/admin/couriers/', 'couriers', 'config:read'],
    ['/admin/customs-duty/', 'customsDuty', 'config:read'],
    ['/admin/config/', 'config', 'config:read'],
    ['/admin/staff/', 'staff', 'staff:manage'],
    ['/admin/audit/', 'audit', 'audit:read'],
  ] },
];

/** Staff who can open this many pages or fewer see every section expanded: collapsing would only hide things. */
const EXPAND_ALL_UP_TO = 10;
const OPEN_GROUPS_KEY = 'rl.admin.navOpen';

function isActiveHref(href: string, pathname: string) {
  if (href === '/admin/') return pathname === '/admin/';
  return pathname.startsWith(href)
    && !(href === '/admin/lockers/' && pathname.startsWith('/admin/lockers/receive'))
    && !(href === '/admin/shopping-requests/' && pathname.startsWith('/admin/shopping-requests/new'))
    && !(href === '/admin/shipments/' && pathname.startsWith('/admin/shipments/new'));
}

function AdminSidebarNav({ permissions, pathname }: { permissions: Permission[]; pathname: string }) {
  const allowed = ([, , p]: NavItem) => [p].flat().some((x) => permissions.includes(x));
  const groups = NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter(allowed) })).filter((g) => g.items.length > 0);
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  const activeGroup = groups.find((g) => g.items.some(([href]) => isActiveHref(href, pathname)))?.key;

  // Only rendered once the staff member's permissions have loaded in the browser, so localStorage is available here.
  const [open, setOpen] = useState<string[]>(() => {
    try { return JSON.parse(window.localStorage.getItem(OPEN_GROUPS_KEY) ?? '[]') as string[]; } catch { return []; }
  });
  const toggle = (key: string, isOpen: boolean) => {
    const next = isOpen ? open.filter((k) => k !== key) : [...open, key];
    setOpen(next);
    try { window.localStorage.setItem(OPEN_GROUPS_KEY, JSON.stringify(next)); } catch { /* storage may be unavailable */ }
  };

  const link = ([href, key]: NavItem) => (
    <li key={href}>
      <Link href={href} aria-current={isActiveHref(href, pathname) ? 'page' : undefined} className={cx('block rounded-lg px-3 py-2 text-sm font-medium', isActiveHref(href, pathname) ? 'bg-accent-400 text-charcoal-950' : 'hover:bg-white/10')}>
        {t(`admin.nav.${key}`)}
      </Link>
    </li>
  );

  return (
    <nav aria-label="Admin" className="min-h-0 flex-1 overflow-y-auto pb-3">
      <ul className="space-y-0.5 px-3">
        {allowed(DASHBOARD) && link(DASHBOARD)}
      </ul>
      {groups.map((g) => {
        // The section holding the current page always stays open, so the highlighted link is never hidden.
        const isOpen = total <= EXPAND_ALL_UP_TO || g.key === activeGroup || open.includes(g.key);
        const id = `admin-nav-${g.key}`;
        return (
          <div key={g.key} className="mt-3 px-3">
            <button type="button" aria-expanded={isOpen} aria-controls={id} onClick={() => toggle(g.key, isOpen)} disabled={total <= EXPAND_ALL_UP_TO || g.key === activeGroup}
              className={cx('flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-xs font-bold uppercase tracking-wider disabled:cursor-default', g.key === activeGroup ? 'text-accent-400' : 'text-mist-200/60 hover:text-mist-50 disabled:hover:text-mist-200/60')}>
              <span>{t(`admin.navGroups.${g.key}`)}</span>
              <span className="flex items-center gap-1.5">
                {!isOpen && <span className="rounded-full bg-white/10 px-1.5 text-[10px] font-semibold tracking-normal">{g.items.length}</span>}
                <svg aria-hidden="true" viewBox="0 0 20 20" className={cx('h-3.5 w-3.5 transition-transform', isOpen ? 'rotate-90' : '')}><path fill="currentColor" d="M7.3 4.3a1 1 0 0 1 1.4 0l5 5a1 1 0 0 1 0 1.4l-5 5a1 1 0 0 1-1.4-1.4L11.6 10 7.3 5.7a1 1 0 0 1 0-1.4Z" /></svg>
              </span>
            </button>
            <ul id={id} hidden={!isOpen} className="mt-0.5 space-y-0.5">
              {g.items.map(link)}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

function Guarded({ children }: { children: ReactNode }) {
  const { session, loading, signOut } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const me = useApi<AdminMe>(session ? '/admin/me' : null, 'admin');

  useEffect(() => {
    if (!loading && !session) router.replace(`/admin/login/?next=${encodeURIComponent(pathname)}`);
  }, [loading, session, router, pathname]);

  if (me.error) return <div className="p-8"><Alert tone="error" title={me.error.message}><button className="underline" onClick={async () => { await signOut(); router.replace('/admin/login/'); }}>{t('common.signOut')}</button></Alert></div>;
  if (loading || !session || !me.data) return <div className="p-8"><Loading /></div>;
  const admin = me.data;
  const items = [DASHBOARD, ...NAV_GROUPS.flatMap((g) => g.items)].filter(([, , p]) => [p].flat().some((x) => admin.permissions.includes(x)));
  const isActive = (href: string) => isActiveHref(href, pathname);

  return (
    <AdminContext.Provider value={admin}>
      <div className="flex min-h-screen bg-mist-100">
        {/* Sticky, full-height column: the menu scrolls inside it so the deployed version stays pinned at the bottom left. */}
        <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col bg-navy-950 text-mist-200 md:flex">
          <div className="flex shrink-0 items-center gap-2 px-5 py-5">
            <LogoMark tone="dark" className="h-9 w-auto" />
            <span className="text-sm font-extrabold tracking-[0.18em] text-mist-50">ADMIN</span>
          </div>
          <AdminSidebarNav permissions={admin.permissions} pathname={pathname} />
          <BuildFooter />
        </aside>
        <div className="min-w-0 flex-1">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-charcoal-900/10 bg-white px-4 py-3 sm:px-6">
            <nav aria-label="Admin" className="flex max-w-full gap-1 overflow-x-auto md:hidden">
              {items.map(([href, key]) => (
                <Link key={href} href={href} className={cx('whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold', isActive(href) ? 'bg-navy-800 text-white' : 'bg-charcoal-900/5')}>{t(`admin.nav.${key}`)}</Link>
              ))}
            </nav>
            <div className="ml-auto flex items-center gap-3 text-sm">
              <Link href="/admin/profile/" className="hidden text-charcoal-600 underline-offset-2 hover:underline sm:inline" title={t('admin.staff.myProfile')}>{admin.email}</Link>
              {admin.roles.map((r) => <Badge key={r} tone="accent">{r}</Badge>)}
              <button className="font-semibold underline" onClick={async () => { await signOut(); router.replace('/admin/login/'); }}>{t('common.signOut')}</button>
            </div>
          </header>
          <main id="main" className="p-4 sm:p-6 lg:p-8">{children}</main>
        </div>
      </div>
    </AdminContext.Provider>
  );
}

/** The release, commit and environment this admin was deployed from (set by scripts/deploy-frontend.sh). */
function BuildFooter() {
  return (
    <div className="shrink-0 border-t border-white/10 px-5 py-3 text-xs text-mist-200/70" data-testid="admin-build-info">
      <p className="font-semibold text-mist-100" title={t('admin.build.version')}>{buildLabel(buildInfo)}</p>
      {buildInfo.commit && <p className="font-mono" title={t('admin.build.commit')}>{buildInfo.commit}</p>}
    </div>
  );
}

export function AdminShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return (
    <AuthProvider realm="admin">
      {pathname.startsWith('/admin/login') || pathname.startsWith('/admin/forgot-password') ? <main id="main" className="flex min-h-screen items-start justify-center bg-navy-950 px-4 pt-20"><div className="w-full max-w-md">{children}</div></main> : <Guarded>{children}</Guarded>}
    </AuthProvider>
  );
}

/** Shows the page to anyone holding the permission (or any one of several). */
export function RequirePermission({ permission, children }: { permission: Permission | Permission[]; children: ReactNode }) {
  const { can } = useAdmin();
  return [permission].flat().some(can) ? <>{children}</> : <Alert tone="warning">{t('admin.noPermission')}</Alert>;
}
