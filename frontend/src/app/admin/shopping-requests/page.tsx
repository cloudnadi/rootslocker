'use client';

import { SHOPPING_REQUEST_STATUSES, type ShoppingRequest } from '@rootslocker/shared';
import { RequirePermission } from '@/components/admin/AdminShell';
import { AdminLink, StatusFilteredList } from '@/components/admin/common';
import { PageHeader, StatusBadge, Td } from '@/components/ui';
import { t } from '@/i18n';
import { date } from '@/lib/format';

export default function AdminShoppingRequests() {
  return (
    <RequirePermission permission="shopping:read">
      <PageHeader title={t('admin.nav.shopping')} />
      <StatusFilteredList<ShoppingRequest>
        basePath="/admin/shopping-requests"
        statuses={SHOPPING_REQUEST_STATUSES}
        statusEntity="shopping"
        initialStatus="SUBMITTED"
        head={['Request', 'Items', 'Locker', t('common.status'), 'Agent', 'Created']}
        row={(r) => (
          <>
            <Td><AdminLink href={`/admin/shopping-requests/view/?id=${r.id}`}>{r.requestNumber}</AdminLink></Td>
            <Td>{r.items.map((i) => `${i.quantity}× ${i.productName}`).join(', ')}</Td>
            <Td className="font-mono">{r.lockerId}</Td>
            <Td><StatusBadge entity="shopping" status={r.status} /></Td>
            <Td>{r.assignedAgentId ? r.assignedAgentId.slice(0, 10) : '—'}</Td>
            <Td>{date(r.createdAt, true)}</Td>
          </>
        )}
      />
    </RequirePermission>
  );
}
