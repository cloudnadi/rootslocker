'use client';

import { GIFT_ORDER_STATUSES, type GiftOrder, countryLabel } from '@rootslocker/shared';
import { RequirePermission } from '@/components/admin/AdminShell';
import { AdminLink, StatusFilteredList } from '@/components/admin/common';
import { Badge, PageHeader, StatusBadge, Td } from '@/components/ui';
import { t } from '@/i18n';
import { date } from '@/lib/format';

export default function AdminGifts() {
  return (
    <RequirePermission permission="shipments:read">
      <PageHeader title={t('admin.nav.gifts')} intro="Hampers to quote, prepare, pack and dispatch — within India and worldwide." />
      <StatusFilteredList<GiftOrder>
        basePath="/admin/gift-orders"
        statuses={GIFT_ORDER_STATUSES}
        statusEntity="gift"
        initialStatus="PAID"
        head={['Gift order', 'Hamper', 'Mode', 'Recipient', 'Deliver by', t('common.status'), 'Created']}
        row={(g) => (
          <>
            <Td><AdminLink href={`/admin/gifts/view/?id=${g.id}`}>{g.giftOrderNumber}</AdminLink></Td>
            <Td>{g.quantity} × {g.productName}</Td>
            <Td><Badge tone={g.mode === 'LOCAL' ? 'green' : 'blue'}>{g.mode === 'LOCAL' ? 'India' : 'International'}</Badge></Td>
            <Td>{g.recipient.name}<p className="text-xs text-charcoal-600">{g.recipient.city}, {countryLabel(g.recipient.country)}</p></Td>
            <Td>{g.preferredDeliveryDate ? date(g.preferredDeliveryDate) : '—'}</Td>
            <Td><StatusBadge entity="gift" status={g.status} /></Td>
            <Td>{date(g.createdAt)}</Td>
          </>
        )}
      />
    </RequirePermission>
  );
}
