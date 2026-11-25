'use client';

import Link from 'next/link';
import type { AppNotification, Money } from '@rootslocker/shared';
import { useProfile } from '@/components/account/AccountShell';
import { Card, ErrorState, LinkButton, Loading, PageHeader, Stat } from '@/components/ui';
import { t } from '@/i18n';
import { useApi } from '@/lib/api';
import { date, inr, money, weight } from '@/lib/format';

interface Dashboard {
  locker: { lockerId: string; status: string; itemCount: number; readyCount: number; inProgressCount: number; expectedCount: number; totalWeightGrams: number; storageDays: number; freeStorageDays: number; accruedStorageFeeInr: number };
  shoppingRequests: Record<'pending' | 'inProgress' | 'purchased' | 'completed', number>;
  shipments: Record<'preparing' | 'quotationPending' | 'paymentPending' | 'beingPacked' | 'shipped' | 'delivered', number>;
  payments: Record<'pending' | 'paid' | 'failed' | 'refunded', number>;
  actionRequired: { quotationsToReview: { id: string; quotationNumber: string }[]; paymentsDue: { id: string; paymentId: string; amount: Money; status?: string }[] };
  notifications: AppNotification[];
}

function Counts({ title, href, values }: { title: string; href: string; values: [string, number][] }) {
  return (
    <Card>
      <div className="flex items-center justify-between">
        <h2 className="font-bold">{title}</h2>
        <Link href={href} className="text-sm font-semibold text-accent-700 underline">{t('common.view')}</Link>
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-3">
        {values.map(([k, v]) => (
          <div key={k} className="rounded-xl bg-mist-100 px-3 py-2">
            <dt className="text-xs text-charcoal-600">{t(`account.cards.${k}`)}</dt>
            <dd className="text-xl font-bold">{v}</dd>
          </div>
        ))}
      </dl>
    </Card>
  );
}

export default function DashboardPage() {
  const { profile } = useProfile();
  const { data, error, loading, reload } = useApi<Dashboard>('/me/dashboard');
  if (loading) return <Loading />;
  if (error || !data) return <ErrorState error={error} onRetry={reload} />;
  const actions = data.actionRequired;
  return (
    <>
      <PageHeader
        title={t('account.dashboardTitle', { name: profile.fullName.split(' ')[0] })}
        intro={t('account.dashboardIntro')}
        actions={<><LinkButton href="/account/shopping-requests/new/" variant="accent">{t('services.personalShopper.cta')}</LinkButton><LinkButton href="/account/locker/" variant="secondary">{t('services.locker.cta')}</LinkButton></>}
      />
      {(actions.quotationsToReview.length > 0 || actions.paymentsDue.length > 0) && (
        <Card className="mb-6 border-accent-400 bg-accent-50">
          <h2 className="font-bold">{t('common.actionRequired')}</h2>
          <ul className="mt-3 space-y-2 text-sm">
            {actions.quotationsToReview.map((q) => (
              <li key={q.id}><Link className="font-semibold underline" href={`/account/quotations/view/?id=${q.id}`}>{t('account.actionQuote', { ref: q.quotationNumber })}</Link></li>
            ))}
            {actions.paymentsDue.map((p) => (
              <li key={p.id}><Link className="font-semibold underline" href={`/account/payments/#payment-${p.id}`}>{t(p.status === 'FAILED' ? 'account.actionRetry' : 'account.actionPay', { ref: `${p.paymentId} · ${money(p.amount)}` })}</Link></li>
            ))}
          </ul>
        </Card>
      )}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="bg-navy-800 text-mist-100 lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-widest text-accent-400">{t('account.cards.locker')}</p>
              <p className="mt-1 font-mono text-2xl font-bold text-mist-50">{data.locker.lockerId}</p>
            </div>
            <LinkButton href="/account/locker/" variant="accent">{t('services.consolidation.cta')}</LinkButton>
          </div>
          <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-4 [&_*]:!text-mist-100">
            <Stat
              label={t('account.cards.items')}
              value={data.locker.readyCount}
              sub={[data.locker.inProgressCount ? t('account.cards.itemsInProgress', { count: data.locker.inProgressCount }) : '', data.locker.expectedCount ? t('account.cards.itemsExpected', { count: data.locker.expectedCount }) : ''].filter(Boolean).join(' · ') || undefined}
            />
            <Stat label={t('account.cards.weight')} value={weight(data.locker.totalWeightGrams)} />
            <Stat label={t('account.cards.storage')} value={`${data.locker.storageDays}d`} sub={t('account.cards.storageDays', { days: data.locker.storageDays, free: data.locker.freeStorageDays })} />
            <Stat label={t('common.status')} value={t(`status.locker.${data.locker.status}`)} sub={data.locker.accruedStorageFeeInr ? inr(data.locker.accruedStorageFeeInr) : undefined} />
          </div>
        </Card>
        <Counts title={t('account.cards.shopping')} href="/account/shopping-requests/" values={Object.entries(data.shoppingRequests)} />
        <Counts title={t('account.cards.shipments')} href="/account/shipments/" values={Object.entries(data.shipments)} />
        <Counts title={t('account.cards.payments')} href="/account/payments/" values={Object.entries(data.payments)} />
        <Card>
          <div className="flex items-center justify-between">
            <h2 className="font-bold">{t('account.cards.notifications')}</h2>
            <Link href="/account/notifications/" className="text-sm font-semibold text-accent-700 underline">{t('common.view')}</Link>
          </div>
          {data.notifications.length ? (
            <ul className="mt-4 space-y-3">
              {data.notifications.map((n) => (
                <li key={n.id} className="border-l-2 border-accent-400 pl-3">
                  <p className="text-sm font-semibold">{n.link ? <Link href={n.link} className="hover:underline">{n.title}</Link> : n.title}</p>
                  <p className="text-xs text-charcoal-600">{date(n.createdAt, true)}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-4 text-sm text-charcoal-600">{t('account.noNotifications')}</p>
          )}
        </Card>
      </div>
    </>
  );
}
