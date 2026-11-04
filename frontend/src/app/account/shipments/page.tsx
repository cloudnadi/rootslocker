'use client';

import Link from 'next/link';
import type { NextAction, Shipment } from '@rootslocker/shared';
import { DataTable, EmptyState, ErrorState, LinkButton, Loading, PageHeader, StatusBadge, Td } from '@/components/ui';
import { t } from '@/i18n';
import { useApi } from '@/lib/api';
import { date, weight } from '@/lib/format';

export default function ShipmentsPage() {
  const { data, error, loading, reload } = useApi<{ items: (Shipment & { nextAction: NextAction })[] }>('/me/shipments');
  return (
    <>
      <PageHeader title={t('shipments.title')} actions={<LinkButton href="/account/locker/?ship=1" variant="accent">{t('locker.requestShipping')}</LinkButton>} />
      {loading ? <Loading /> : error ? <ErrorState error={error} onRetry={reload} /> : !data?.items.length ? <EmptyState title={t('shipments.empty')} action={<LinkButton href="/account/locker/?ship=1">{t('locker.requestShipping')}</LinkButton>} /> : (
        <DataTable head={[t('shipments.number'), t('shipments.destination'), t('shipments.totalWeight'), t('common.status'), t('common.whatNext'), t('common.date')]}>
          {data.items.map((s) => (
            <tr key={s.id}>
              <Td><Link className="font-semibold underline" href={`/account/shipments/view/?id=${s.id}`}>{s.shipmentNumber}</Link></Td>
              <Td>{s.destinationAddress.city}, {s.destinationAddress.country}</Td>
              <Td>{weight(s.packedWeightGrams ?? s.totalWeightGrams)}</Td>
              <Td><StatusBadge entity="shipment" status={s.status} /></Td>
              <Td className={s.nextAction.customerMustAct ? 'font-semibold text-accent-800' : 'text-charcoal-600'}>{t(s.nextAction.key)}</Td>
              <Td>{date(s.createdAt)}</Td>
            </tr>
          ))}
        </DataTable>
      )}
    </>
  );
}
