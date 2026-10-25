'use client';

import Link from 'next/link';
import type { SupportTicket } from '@rootslocker/shared';
import { DataTable, EmptyState, ErrorState, LinkButton, Loading, PageHeader, StatusBadge, Td } from '@/components/ui';
import { t } from '@/i18n';
import { useApi } from '@/lib/api';
import { date } from '@/lib/format';

export default function SupportPage() {
  const { data, error, loading, reload } = useApi<{ items: SupportTicket[] }>('/me/support/tickets');
  return (
    <>
      <PageHeader title={t('support.title')} actions={<LinkButton href="/account/support/new/" variant="accent">{t('support.new')}</LinkButton>} />
      {loading ? <Loading /> : error ? <ErrorState error={error} onRetry={reload} /> : !data?.items.length ? <EmptyState title={t('support.empty')} /> : (
        <DataTable head={[t('support.ticket'), t('support.subject'), t('support.category'), t('common.status'), t('common.date')]}>
          {data.items.map((tk) => (
            <tr key={tk.id}>
              <Td><Link className="font-semibold underline" href={`/account/support/view/?id=${tk.id}`}>{tk.ticketNumber}</Link></Td>
              <Td>{tk.subject}</Td>
              <Td>{t(`support.categories.${tk.category}`)}</Td>
              <Td><StatusBadge entity="ticket" status={tk.status} /></Td>
              <Td>{date(tk.lastMessageAt, true)}</Td>
            </tr>
          ))}
        </DataTable>
      )}
    </>
  );
}
