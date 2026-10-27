'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import type { Locker, LockerItem, UserProfile } from '@rootslocker/shared';
import { RequirePermission } from '@/components/admin/AdminShell';
import { AdminLink, useAdminApi } from '@/components/admin/common';
import { DataTable, ErrorState, LinkButton, Loading, PageHeader, StatusBadge, Td } from '@/components/ui';
import { t } from '@/i18n';
import { date, weight } from '@/lib/format';

function LockerView() {
  const id = useSearchParams().get('id');
  const { data, error, loading, reload } = useAdminApi<{ locker: Locker; customer?: UserProfile; items: LockerItem[] }>(id ? `/admin/lockers/${id}` : null);
  if (loading) return <Loading />;
  if (error || !data) return <ErrorState error={error} onRetry={reload} />;
  return (
    <>
      <PageHeader
        title={data.locker.lockerId}
        intro={data.customer ? `${data.customer.fullName} · ${data.customer.email}` : undefined}
        actions={<><StatusBadge entity="locker" status={data.locker.status} /><LinkButton variant="accent" href={`/admin/lockers/receive/?locker=${data.locker.lockerId}`}>{t('admin.nav.receive')}</LinkButton></>}
      />
      {data.customer && <p className="mb-4"><AdminLink href={`/admin/customers/view/?id=${data.customer.userId}`}>Customer profile →</AdminLink></p>}
      <DataTable head={['Item', t('common.status'), 'Weight', 'Location', 'Received', 'Deadline']}>
        {data.items.map((i) => (
          <tr key={i.id}>
            <Td><AdminLink href={`/admin/lockers/item/?id=${i.id}`}>{i.productName}</AdminLink></Td>
            <Td><StatusBadge entity="lockerItem" status={i.status} /></Td>
            <Td>{weight(i.weightGrams)}</Td>
            <Td>{i.storageLocation}</Td>
            <Td>{date(i.receivedAt)}</Td>
            <Td>{date(i.storageDeadline)}</Td>
          </tr>
        ))}
      </DataTable>
    </>
  );
}

export default function Page() {
  return <RequirePermission permission="lockers:read"><Suspense fallback={<Loading />}><LockerView /></Suspense></RequirePermission>;
}
