'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import type { PaginatedResult } from '@rootslocker/shared';
import { Button, DataTable, EmptyState, ErrorState, Loading, Select } from '@/components/ui';
import { t } from '@/i18n';
import { api, ApiError, useApi } from '@/lib/api';

export const adminApi = <T,>(path: string, opts: Omit<Parameters<typeof api>[1], 'realm'> = {}) => api<T>(path, { ...opts, realm: 'admin' });
export const useAdminApi = <T,>(path: string | null) => useApi<T>(path, 'admin');

export function errorText(err: unknown) {
  if (err instanceof ApiError) return [err.message, ...(err.details ?? []).map((d) => `${d.path}: ${d.message}`)].join(' — ');
  return t('common.errorGeneric');
}

/** Paginated admin list with an optional status filter backed by the status GSI. */
export function StatusFilteredList<T extends { id: string }>({
  basePath,
  statuses,
  statusEntity,
  head,
  row,
  initialStatus = '',
}: {
  basePath: string;
  statuses?: readonly string[];
  statusEntity?: string;
  head: string[];
  row: (item: T) => ReactNode;
  initialStatus?: string;
}) {
  const [status, setStatus] = useState(initialStatus);
  const [cursor, setCursor] = useState<string>();
  const qs = new URLSearchParams({ limit: '25', ...(status ? { status } : {}), ...(cursor ? { cursor } : {}) });
  const { data, error, loading, reload } = useAdminApi<PaginatedResult<T>>(`${basePath}?${qs}`);
  return (
    <div className="space-y-4">
      {statuses && (
        <div className="max-w-xs">
          <Select label={t('common.status')} value={status} onChange={(e) => { setCursor(undefined); setStatus(e.target.value); }}>
            <option value="">{t('common.all')}</option>
            {statuses.map((s) => <option key={s} value={s}>{statusEntity ? t(`status.${statusEntity}.${s}`) : s}</option>)}
          </Select>
        </div>
      )}
      {loading ? <Loading /> : error ? <ErrorState error={error} onRetry={reload} /> : !data?.items.length ? <EmptyState title={t('common.none')} /> : (
        <>
          <DataTable head={head}>{data.items.map((i) => <tr key={i.id}>{row(i)}</tr>)}</DataTable>
          <div className="flex gap-2">
            {cursor && <Button variant="secondary" onClick={() => setCursor(undefined)}>« First page</Button>}
            {data.nextCursor && <Button variant="secondary" onClick={() => setCursor(data.nextCursor)}>{t('common.next')} »</Button>}
          </div>
        </>
      )}
    </div>
  );
}

export function AdminLink({ href, children }: { href: string; children: ReactNode }) {
  return <Link href={href} className="font-semibold text-charcoal-900 underline decoration-accent-500 underline-offset-2">{children}</Link>;
}

export function JsonDiff({ value }: { value: unknown }) {
  if (value === undefined || value === null) return <span className="text-charcoal-500">—</span>;
  const text = JSON.stringify(value);
  return <code className="block max-w-md break-all text-xs text-charcoal-700">{text.length > 400 ? `${text.slice(0, 400)}…` : text}</code>;
}
