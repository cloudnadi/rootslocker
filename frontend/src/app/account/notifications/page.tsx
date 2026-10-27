'use client';

import Link from 'next/link';
import type { AppNotification, PaginatedResult } from '@rootslocker/shared';
import { Button, EmptyState, ErrorState, Loading, PageHeader, cx } from '@/components/ui';
import { t } from '@/i18n';
import { api, useApi } from '@/lib/api';
import { date } from '@/lib/format';

export default function NotificationsPage() {
  const { data, error, loading, reload } = useApi<PaginatedResult<AppNotification>>('/me/notifications');
  return (
    <>
      <PageHeader title={t('notifications.title')} actions={<Button variant="secondary" onClick={async () => { await api('/me/notifications/read-all', { body: {} }); void reload(); }}>{t('notifications.markAll')}</Button>} />
      {loading ? <Loading /> : error ? <ErrorState error={error} onRetry={reload} /> : !data?.items.length ? <EmptyState title={t('notifications.empty')} /> : (
        <ul className="space-y-3">
          {data.items.map((n) => (
            <li key={n.id} className={cx('rounded-2xl border bg-white p-4', n.readAt ? 'border-charcoal-900/10' : 'border-accent-400')}>
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="font-semibold">{!n.readAt && <span className="sr-only">Unread: </span>}{n.title}</p>
                  <p className="mt-1 text-sm text-charcoal-700">{n.body}</p>
                  {n.link && (
                    <Link href={n.link} onClick={() => void api(`/me/notifications/${n.id}/read`, { body: {} })} className="mt-2 inline-block text-sm font-semibold text-accent-700 underline">
                      {t('common.view')}
                    </Link>
                  )}
                </div>
                <time className="shrink-0 text-xs text-charcoal-600" dateTime={n.createdAt}>{date(n.createdAt, true)}</time>
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
