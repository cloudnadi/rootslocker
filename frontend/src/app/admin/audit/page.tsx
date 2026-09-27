'use client';

import type { AuditLogEntry } from '@rootslocker/shared';
import { useState } from 'react';
import { RequirePermission } from '@/components/admin/AdminShell';
import { JsonDiff, useAdminApi } from '@/components/admin/common';
import { Button, DataTable, ErrorState, Input, Loading, PageHeader, Td } from '@/components/ui';
import { t } from '@/i18n';
import { date } from '@/lib/format';

export default function AuditPage() {
  const [filter, setFilter] = useState({ entityType: '', entityId: '' });
  const [applied, setApplied] = useState(filter);
  const [cursor, setCursor] = useState<string>();
  const qs = new URLSearchParams({ limit: '50', ...(applied.entityType && applied.entityId ? applied : {}), ...(cursor ? { cursor } : {}) });
  const { data, error, loading, reload } = useAdminApi<{ items: AuditLogEntry[]; nextCursor?: string }>(`/admin/audit?${qs}`);
  return (
    <RequirePermission permission="audit:read">
      <PageHeader title={t('admin.nav.audit')} intro="Immutable record of every sensitive action. Entries cannot be edited or deleted from the application." />
      <form className="mb-6 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); setCursor(undefined); setApplied(filter); }}>
        <Input label="Entity type" placeholder="LOCKER_ITEM, PAYMENT, CONFIG…" value={filter.entityType} onChange={(e) => setFilter((f) => ({ ...f, entityType: e.target.value.toUpperCase() }))} optional />
        <Input label="Entity ID" value={filter.entityId} onChange={(e) => setFilter((f) => ({ ...f, entityId: e.target.value }))} optional />
        <Button type="submit" variant="secondary">{t('common.filter')}</Button>
      </form>
      {loading ? <Loading /> : error ? <ErrorState error={error} onRetry={reload} /> : (
        <>
          <DataTable head={['When', 'Actor', 'Action', 'Entity', 'Before', 'After', 'IP']}>
            {data?.items.map((a) => (
              <tr key={a.id}>
                <Td className="whitespace-nowrap">{date(a.timestamp, true)}</Td>
                <Td>{a.actorType}<br /><span className="text-xs text-charcoal-600">{a.actorEmail ?? a.actorId}</span></Td>
                <Td className="font-mono text-xs">{a.action}</Td>
                <Td className="text-xs">{a.entityType}<br />{a.entityId}</Td>
                <Td><JsonDiff value={a.previousValue} /></Td>
                <Td><JsonDiff value={a.newValue} /></Td>
                <Td className="text-xs">{a.ipAddress ?? '—'}</Td>
              </tr>
            ))}
          </DataTable>
          {data?.nextCursor && <Button className="mt-4" variant="secondary" onClick={() => setCursor(data.nextCursor)}>{t('common.next')} »</Button>}
        </>
      )}
    </RequirePermission>
  );
}
