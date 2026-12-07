'use client';

import { SHIPMENT_STATUSES, type Shipment, countryLabel } from '@rootslocker/shared';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { AdminLink, StatusFilteredList } from '@/components/admin/common';
import { LinkButton, PageHeader, StatusBadge, Td } from '@/components/ui';
import { t } from '@/i18n';
import { date, weight } from '@/lib/format';

export default function AdminShipments() {
  const { can } = useAdmin();
  return (
    <RequirePermission permission="shipments:read">
      <PageHeader title={t('admin.nav.shipments')} actions={can('shipments:create_on_behalf') ? <LinkButton href="/admin/shipments/new/">{t('admin.nav.shipmentNew')}</LinkButton> : undefined} />
      <StatusFilteredList<Shipment>
        basePath="/admin/shipments"
        statuses={SHIPMENT_STATUSES}
        statusEntity="shipment"
        initialStatus="CONSOLIDATION_REQUESTED"
        head={['Shipment', 'Locker', 'Destination', 'Items', 'Weight', t('common.status'), 'Carrier', 'Created']}
        row={(s) => (
          <>
            <Td><AdminLink href={`/admin/shipments/view/?id=${s.id}`}>{s.shipmentNumber}</AdminLink></Td>
            <Td className="font-mono">{s.lockerId}</Td>
            <Td>{s.destinationAddress.city}, {countryLabel(s.destinationAddress.country)}</Td>
            <Td>{s.itemIds.length}</Td>
            <Td>{weight(s.packedWeightGrams ?? s.totalWeightGrams)}</Td>
            <Td><StatusBadge entity="shipment" status={s.status} /></Td>
            <Td>{s.carrierCode ?? '—'} {s.trackingNumber && <span className="font-mono text-xs">{s.trackingNumber}</span>}</Td>
            <Td>{date(s.createdAt)}</Td>
          </>
        )}
      />
    </RequirePermission>
  );
}
