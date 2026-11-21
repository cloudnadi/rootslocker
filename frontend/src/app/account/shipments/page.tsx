'use client';

import Link from 'next/link';
import type { NextAction, Shipment } from '@rootslocker/shared';
import type { CustomerItem } from '@/components/account/types';
import { Alert, DataTable, EmptyState, ErrorState, LinkButton, Loading, PageHeader, StatusBadge, Td } from '@/components/ui';
import { t } from '@/i18n';
import { useApi } from '@/lib/api';
import { date, weight } from '@/lib/format';

export default function ShipmentsPage() {
  const { data, error, loading, reload } = useApi<{ items: (Shipment & { nextAction: NextAction })[] }>('/me/shipments');
  // "Request shipping" only leads somewhere when the locker has items ready to ship; otherwise say why and what to do.
  const lockerItems = useApi<{ items: CustomerItem[] }>('/me/locker/items');
  const readyKnown = !lockerItems.loading && !lockerItems.error;
  const hasReady = readyKnown && !!lockerItems.data?.items.some((i) => i.display.group === 'ready');
  const nothingReady = readyKnown && !hasReady;
  const requestButton = (variant?: 'accent') => (hasReady ? <LinkButton href="/account/locker/?ship=1" variant={variant}>{t('locker.requestShipping')}</LinkButton> : undefined);
  return (
    <>
      <PageHeader title={t('shipments.title')} actions={requestButton('accent')} />
      {nothingReady && (
        <div className="mb-6" data-testid="nothing-ready">
          <Alert tone="info">
            {t('shipments.nothingReady')}{' '}
            <Link href="/account/packages/new/" className="font-semibold underline">{t('locker.expectPackage')}</Link>
          </Alert>
        </div>
      )}
      {loading ? <Loading /> : error ? <ErrorState error={error} onRetry={reload} /> : !data?.items.length ? <EmptyState title={t('shipments.empty')} action={requestButton()} /> : (
        <DataTable head={[t('shipments.number'), t('shipments.destination'), t('shipments.totalWeight'), t('common.status'), t('common.whatNext'), t('common.date')]}>
          {data.items.map((s) => (
            <tr key={s.id}>
              <Td><Link className="font-semibold underline" href={`/account/shipments/view/?id=${s.id}`}>{s.shipmentNumber}</Link></Td>
              <Td>{s.destinationAddress.city}, {s.destinationAddress.country}</Td>
              <Td>{weight(s.packedWeightGrams ?? s.totalWeightGrams)}</Td>
              <Td><StatusBadge entity="shipment" status={s.status} itemCount={s.itemIds?.length} /></Td>
              <Td className={s.nextAction.customerMustAct ? 'font-semibold text-accent-800' : 'text-charcoal-600'}>{t(s.nextAction.key)}</Td>
              <Td>{date(s.createdAt)}</Td>
            </tr>
          ))}
        </DataTable>
      )}
    </>
  );
}
