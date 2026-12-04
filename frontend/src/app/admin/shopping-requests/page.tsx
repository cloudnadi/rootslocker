'use client';

import { SHOPPING_REQUEST_STATUSES, type ShoppingRequest } from '@rootslocker/shared';
import { RequirePermission } from '@/components/admin/AdminShell';
import { AdminLink, StatusFilteredList } from '@/components/admin/common';
import { useAdmin } from '@/components/admin/AdminShell';
import { LinkButton, PageHeader, StatusBadge, Td } from '@/components/ui';
import { t } from '@/i18n';
import { date } from '@/lib/format';

export default function AdminShoppingRequests() {
  const { can } = useAdmin();
  return (
    <RequirePermission permission="shopping:read">
      <PageHeader title={t('admin.nav.shopping')} actions={can('shopping:create_on_behalf') ? <LinkButton href="/admin/shopping-requests/new/">{t('admin.nav.shoppingNew')}</LinkButton> : undefined} />
      <StatusFilteredList<ShoppingRequest>
        basePath="/admin/shopping-requests"
        statuses={SHOPPING_REQUEST_STATUSES}
        statusEntity="shopping"
        initialStatus="SUBMITTED"
        head={['Request', 'Items', 'Locker', t('common.status'), 'Agent', 'Created', 'Via']}
        row={(r) => (
          <>
            <Td><AdminLink href={`/admin/shopping-requests/view/?id=${r.id}`}>{r.requestNumber}</AdminLink></Td>
            <Td>{r.items.map((i) => `${i.quantity}× ${i.productName}`).join(', ')}</Td>
            <Td className="font-mono">{r.lockerId}</Td>
            <Td><StatusBadge entity="shopping" status={r.status} /></Td>
            <Td>{r.assignedAgentId ? r.assignedAgentId.slice(0, 10) : '—'}</Td>
            <Td>{date(r.createdAt, true)}</Td>
            <Td>{r.requestSource === 'admin_created' ? 'Admin' : r.requestSource === 'customer_support' ? 'Support' : 'Customer'}</Td>
          </>
        )}
      />
    </RequirePermission>
  );
}
