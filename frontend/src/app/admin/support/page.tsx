'use client';

import { TICKET_STATUSES, type SupportTicket } from '@rootslocker/shared';
import { RequirePermission } from '@/components/admin/AdminShell';
import { AdminLink, StatusFilteredList } from '@/components/admin/common';
import { PageHeader, StatusBadge, Td } from '@/components/ui';
import { t } from '@/i18n';
import { date } from '@/lib/format';

export default function AdminSupport() {
  return (
    <RequirePermission permission="support:read">
      <PageHeader title={t('admin.nav.support')} />
      <StatusFilteredList<SupportTicket>
        basePath="/admin/support/tickets"
        statuses={TICKET_STATUSES}
        statusEntity="ticket"
        initialStatus="OPEN"
        head={['Ticket', 'Subject', 'Category', 'From', t('common.status'), 'Last message']}
        row={(tk) => (
          <>
            <Td><AdminLink href={`/admin/support/view/?id=${tk.id}`}>{tk.ticketNumber}</AdminLink></Td>
            <Td>{tk.subject}</Td>
            <Td>{t(`support.categories.${tk.category}`)}</Td>
            <Td>{tk.userId ? 'Customer' : `Guest: ${tk.guestEmail}`}</Td>
            <Td><StatusBadge entity="ticket" status={tk.status} /></Td>
            <Td>{date(tk.lastMessageAt, true)}</Td>
          </>
        )}
      />
    </RequirePermission>
  );
}
