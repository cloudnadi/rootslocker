'use client';

import { TICKET_STATUSES, TICKET_TRANSITIONS, type SupportMessage, type SupportTicket } from '@rootslocker/shared';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { AdminLink, adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { Alert, Button, Card, Checkbox, ErrorState, Loading, PageHeader, Select, StatusBadge, Textarea, cx } from '@/components/ui';
import { t } from '@/i18n';
import { date } from '@/lib/format';

type Detail = SupportTicket & { messages: SupportMessage[]; customer?: { userId: string; fullName: string; email: string; lockerId?: string } };

function TicketAdmin() {
  const id = useSearchParams().get('id');
  const { can, userId } = useAdmin();
  const { data: tk, error, loading, reload } = useAdminApi<Detail>(id ? `/admin/support/tickets/${id}` : null);
  const [body, setBody] = useState('');
  const [internal, setInternal] = useState(false);
  const [err, setErr] = useState<string>();
  if (loading) return <Loading />;
  if (error || !tk) return <ErrorState error={error} onRetry={reload} />;
  const next = TICKET_TRANSITIONS[tk.status];
  return (
    <>
      <PageHeader title={tk.subject} intro={`${tk.ticketNumber} · ${t(`support.categories.${tk.category}`)} · ${tk.customer ? `${tk.customer.fullName} (${tk.customer.email})` : `Guest ${tk.guestName} <${tk.guestEmail}>`}`} actions={<StatusBadge entity="ticket" status={tk.status} />} />
      {tk.customer && <p className="mb-4"><AdminLink href={`/admin/customers/view/?id=${tk.customer.userId}`}>Customer profile →</AdminLink></p>}
      {err && <div className="mb-4"><Alert tone="error">{err}</Alert></div>}
      <div className="grid gap-6 xl:grid-cols-[1fr_300px]">
        <div>
          <ol className="space-y-3">
            {tk.messages.map((m) => (
              <li key={m.id} className={cx('rounded-2xl p-4 text-sm', m.internal ? 'border border-dashed border-gold-500 bg-gold-50' : m.authorType === 'CUSTOMER' ? 'bg-white shadow-card' : 'bg-charcoal-900 text-ivory-50')}>
                <p className="text-xs font-semibold opacity-80">{m.internal ? 'INTERNAL NOTE · ' : ''}{m.authorType} {m.authorName ?? ''} · {date(m.createdAt, true)}</p>
                <p className="mt-2 whitespace-pre-line">{m.body}</p>
              </li>
            ))}
          </ol>
          {can('support:write') && (
            <Card className="mt-6">
              <form onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await adminApi(`/admin/support/tickets/${tk.id}/messages`, { body: { message: body, internal } });
                  setBody('');
                  void reload();
                } catch (e2) {
                  setErr(errorText(e2));
                }
              }}>
                <Textarea label={internal ? 'Internal note (never visible to customer)' : 'Reply to customer'} value={body} onChange={(e) => setBody(e.target.value)} required rows={4} />
                <div className="mt-3 flex items-center justify-between gap-3">
                  <Checkbox label="Internal note" checked={internal} onChange={(e) => setInternal(e.target.checked)} />
                  <Button type="submit" disabled={!body.trim()}>{internal ? 'Add note' : t('support.send')}</Button>
                </div>
              </form>
            </Card>
          )}
        </div>
        {can('support:write') && (
          <Card className="h-fit">
            <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); const f = new FormData(e.currentTarget); await adminApi(`/admin/support/tickets/${tk.id}`, { method: 'PATCH', body: { status: f.get('status') } }); void reload(); }}>
              <Select name="status" label={t('common.status')} defaultValue={tk.status}>
                {TICKET_STATUSES.filter((s) => s === tk.status || next.includes(s)).map((s) => <option key={s} value={s}>{t(`status.ticket.${s}`)}</option>)}
              </Select>
              <Button type="submit" variant="secondary">{t('common.save')}</Button>
            </form>
            <Button variant="ghost" className="mt-3" onClick={async () => { await adminApi(`/admin/support/tickets/${tk.id}`, { method: 'PATCH', body: { assignedTo: userId } }); void reload(); }}>Assign to me</Button>
          </Card>
        )}
      </div>
    </>
  );
}

export default function Page() {
  return <RequirePermission permission="support:read"><Suspense fallback={<Loading />}><TicketAdmin /></Suspense></RequirePermission>;
}
