'use client';

import { countryLabel } from '@rootslocker/shared';
import { useState } from 'react';
import type { PaginatedResult, UserProfile } from '@rootslocker/shared';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { AdminLink, adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { RegisterCustomer } from '@/components/admin/RegisterCustomer';
import { Alert, Button, DataTable, EmptyState, ErrorState, Input, Loading, PageHeader, StatusBadge, Td } from '@/components/ui';
import { t } from '@/i18n';
import { date } from '@/lib/format';

export default function CustomersPage() {
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const { can } = useAdmin();
  const [registering, setRegistering] = useState(false);
  const [registered, setRegistered] = useState<UserProfile>();
  const { data, error, loading, reload } = useAdminApi<PaginatedResult<UserProfile>>(`/admin/customers?${new URLSearchParams(query ? { q: query } : {})}`);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string>();

  async function downloadContacts() {
    setDownloading(true);
    setDownloadError(undefined);
    try {
      const { csv } = await adminApi<{ count: number; csv: string }>('/admin/customers/export');
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `customer-contacts-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setDownloadError(errorText(err));
    } finally {
      setDownloading(false);
    }
  }

  return (
    <RequirePermission permission="customers:read">
      <PageHeader
        title={t('admin.nav.customers')}
        actions={(
          <>
            {can('customers:export') && <Button variant="secondary" onClick={() => void downloadContacts()} disabled={downloading}>{downloading ? t('admin.customers.downloadingContacts') : t('admin.customers.downloadContacts')}</Button>}
            {can('customers:register') && !registering && <Button onClick={() => { setRegistered(undefined); setRegistering(true); }}>{t('admin.customers.register')}</Button>}
          </>
        )}
      />
      {downloadError && <div className="mb-4"><Alert tone="error">{downloadError}</Alert></div>}
      {registered && (
        <div className="mb-4" role="status">
          <Alert tone="success">
            {t('admin.customers.registered', { name: registered.fullName, email: registered.email })}{' '}
            <AdminLink href={`/admin/customers/view/?id=${registered.userId}`}>{t('admin.customers.openCustomer')}</AdminLink>
          </Alert>
        </div>
      )}
      {registering && (
        <div className="mb-6">
          <RegisterCustomer onCancel={() => setRegistering(false)} onRegistered={(c) => { setRegistering(false); setRegistered(c); void reload(); }} />
        </div>
      )}
      <form className="mb-6 flex max-w-xl items-end gap-2" onSubmit={(e) => { e.preventDefault(); setQuery(q.trim()); }} role="search">
        <div className="flex-1"><Input label={t('common.search')} placeholder="Name, email or ROOTS-001234" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <Button type="submit">{t('common.search')}</Button>
      </form>
      {loading ? <Loading /> : error ? <ErrorState error={error} onRetry={reload} /> : !data?.items.length ? <EmptyState title={t('common.none')} /> : (
        <DataTable head={['Customer', 'Email', 'Phone', 'Locker', 'Country', t('common.status'), 'Joined']}>
          {data.items.map((u) => (
            <tr key={u.id}>
              <Td><AdminLink href={`/admin/customers/view/?id=${u.userId}`}>{u.fullName}</AdminLink></Td>
              <Td>{u.email}</Td>
              <Td className="whitespace-nowrap">{u.phone || '—'}</Td>
              <Td className="font-mono">{u.lockerId}</Td>
              <Td>{countryLabel(u.country)}</Td>
              <Td><StatusBadge entity="user" status={u.status} /></Td>
              <Td>{date(u.createdAt)}</Td>
            </tr>
          ))}
        </DataTable>
      )}
    </RequirePermission>
  );
}
