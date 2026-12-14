'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, type ReactNode } from 'react';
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

/** Navigation is filtered by permission for usability only — the admin API enforces RBAC. */
const NAV: [string, string, Permission | Permission[]][] = [
  ['/admin/', 'dashboard', 'dashboard:read'],
  ['/admin/customers/', 'customers', 'customers:read'],
  ['/admin/lockers/', 'lockers', 'lockers:read'],
  ['/admin/lockers/receive/', 'receive', 'lockers:write'],
  ['/admin/packages/new/', 'packageNew', 'packages:create_on_behalf'],
  ['/admin/shopping-requests/', 'shopping', 'shopping:read'],
  ['/admin/shopping-requests/new/', 'shoppingNew', 'shopping:create_on_behalf'],
  ['/admin/quotations/', 'quotations', 'quotations:write'],
  ['/admin/shipments/', 'shipments', 'shipments:read'],
  ['/admin/shipments/new/', 'shipmentNew', 'shipments:create_on_behalf'],
  ['/admin/gifts/', 'gifts', 'shipments:read'],
  ['/admin/payments/', 'payments', 'payments:read'],
  ['/admin/invoices/', 'invoices', 'payments:read'],
  ['/admin/expenses/', 'expenses', ['expenses:write', 'expenses:view']],
  ['/admin/profit-loss/', 'profitLoss', 'reports:finance'],
  ['/admin/month-end/', 'monthEnd', 'reports:finance'],
  ['/admin/payroll/', 'payroll', 'payroll:view'],
  ['/admin/claims/', 'claims', ['claims:submit', 'claims:view']],
  ['/admin/overheads/', 'overheads', ['overheads:write', 'overheads:view']],
  ['/admin/costing/', 'costing', 'expenses:view'],
  ['/admin/offers/', 'offers', 'offers:read'],
  ['/admin/welcome-offer/', 'welcomeOffer', 'offers:read'],
  ['/admin/rewards/', 'rewards', 'rewards:read'],
  ['/admin/support/', 'support', 'support:read'],
  ['/admin/identity/', 'identity', 'identity:review'],
  ['/admin/products/', 'products', 'catalog:write'],
  ['/admin/content/', 'content', 'content:write'],
  ['/admin/ship-check/', 'shipCheck', 'shipcheck:manage'],
  ['/admin/couriers/', 'couriers', 'config:read'],
  ['/admin/config/', 'config', 'config:read'],
  ['/admin/audit/', 'audit', 'audit:read'],
  ['/admin/staff/', 'staff', 'staff:manage'],
];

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
  const items = NAV.filter(([, , p]) => [p].flat().some((x) => admin.permissions.includes(x)));
  const isActive = (href: string) => (href === '/admin/' ? pathname === '/admin/' : pathname.startsWith(href) && !(href === '/admin/lockers/' && pathname.startsWith('/admin/lockers/receive')) && !(href === '/admin/shopping-requests/' && pathname.startsWith('/admin/shopping-requests/new')) && !(href === '/admin/shipments/' && pathname.startsWith('/admin/shipments/new')));

  return (
    <AdminContext.Provider value={admin}>
      <div className="flex min-h-screen bg-mist-100">
        {/* Sticky, full-height column: the menu scrolls inside it so the deployed version stays pinned at the bottom left. */}
        <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col bg-navy-950 text-mist-200 md:flex">
          <div className="flex shrink-0 items-center gap-2 px-5 py-5">
            <LogoMark tone="dark" className="h-9 w-auto" />
            <span className="text-sm font-extrabold tracking-[0.18em] text-mist-50">ADMIN</span>
          </div>
          <nav aria-label="Admin" className="min-h-0 flex-1 overflow-y-auto pb-3">
            <ul className="space-y-0.5 px-3">
              {items.map(([href, key]) => (
                <li key={href}>
                  <Link href={href} aria-current={isActive(href) ? 'page' : undefined} className={cx('block rounded-lg px-3 py-2 text-sm font-medium', isActive(href) ? 'bg-accent-400 text-charcoal-950' : 'hover:bg-white/10')}>
                    {t(`admin.nav.${key}`)}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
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
