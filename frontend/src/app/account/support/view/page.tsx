'use client';

import { useDocumentTitle } from '@/lib/page-title';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import type { SupportMessage, SupportTicket } from '@rootslocker/shared';
import { Button, Card, ErrorState, Loading, PageHeader, StatusBadge, Textarea, cx } from '@/components/ui';
import { t } from '@/i18n';
import { api, useApi } from '@/lib/api';
import { date } from '@/lib/format';

function TicketView() {
  const id = useSearchParams().get('id');
  const { data, error, loading, reload } = useApi<SupportTicket & { messages: SupportMessage[] }>(id ? `/me/support/tickets/${id}` : null);
  useDocumentTitle(data ? `Support ${data.ticketNumber}` : undefined);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  if (loading) return <Loading />;
  if (error || !data) return <ErrorState error={error} onRetry={reload} />;
  return (
    <>
      <PageHeader title={data.subject} intro={`${t('support.ticket')} ${data.ticketNumber} · ${t(`support.categories.${data.category}`)}`} actions={<StatusBadge entity="ticket" status={data.status} />} />
      <ol className="space-y-4">
        {data.messages.map((m) => (
          <li key={m.id} className={cx('max-w-2xl rounded-2xl p-4', m.authorType === 'CUSTOMER' ? 'ml-auto bg-navy-800 text-mist-50' : 'bg-white shadow-card')}>
            <p className="text-xs font-semibold opacity-80">{m.authorType === 'CUSTOMER' ? t('support.you') : t('support.team')} · {date(m.createdAt, true)}</p>
            <p className="mt-2 whitespace-pre-line text-sm">{m.body}</p>
          </li>
        ))}
      </ol>
      <Card className="mt-6">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            await api(`/me/support/tickets/${data.id}/messages`, { body: { message } });
            setMessage('');
            setBusy(false);
            void reload();
          }}
        >
          <Textarea label={t('support.reply')} value={message} onChange={(e) => setMessage(e.target.value)} required maxLength={5000} />
          <Button type="submit" className="mt-3" loading={busy} disabled={!message.trim()}>{t('support.send')}</Button>
        </form>
      </Card>
    </>
  );
}

export default function Page() {
  return <Suspense fallback={<Loading />}><TicketView /></Suspense>;
}
