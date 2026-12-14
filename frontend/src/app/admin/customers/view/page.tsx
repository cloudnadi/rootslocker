'use client';

import { ID_DOCUMENT_LABELS, ID_VERIFICATION_STATUS_LABELS, countryLabel } from '@rootslocker/shared';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import type { Address, AuditLogEntry, CustomerNote, Locker, LockerItem, Order, Payment, Quotation, Shipment, ShoppingRequest, SupportTicket, UserProfile } from '@rootslocker/shared';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { AdminLink, JsonDiff, adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { CustomerCosting } from '@/components/admin/CustomerCosting';
import { CustomerCredit } from '@/components/admin/CustomerCredit';
import { Alert, Badge, Button, Card, DataTable, DefinitionList, ErrorState, Loading, PageHeader, StatusBadge, Td, Textarea } from '@/components/ui';
import { t } from '@/i18n';
import { date, inCurrency, money, weight } from '@/lib/format';

interface C360 {
  profile: UserProfile; locker?: Locker; addresses: Address[]; items: LockerItem[]; requests: ShoppingRequest[]; quotations: Quotation[];
  orders: Order[]; payments: Payment[]; shipments: Shipment[]; tickets: SupportTicket[]; notes: CustomerNote[]; audit: AuditLogEntry[];
}

function Customer() {
  const id = useSearchParams().get('id');
  const { can } = useAdmin();
  const { data, error, loading, reload } = useAdminApi<C360>(id ? `/admin/customers/${id}` : null);
  const [note, setNote] = useState('');
  const [err, setErr] = useState<string>();
  if (loading) return <Loading />;
  if (error || !data) return <ErrorState error={error} onRetry={reload} />;
  const p = data.profile;

  async function setStatus(action: 'suspend' | 'reactivate') {
    const reason = prompt(`Reason to ${action} this account (recorded in the audit log):`);
    if (!reason) return;
    try {
      await adminApi(`/admin/customers/${p.userId}/${action}`, { body: { reason } });
      void reload();
    } catch (e) {
      setErr(errorText(e));
    }
  }

  return (
    <>
      <PageHeader
        title={p.fullName}
        intro={`${p.email} · ${p.lockerId ?? ''}`}
        actions={can('customers:write') && (p.status === 'ACTIVE' ? <Button variant="danger" onClick={() => setStatus('suspend')}>Suspend account</Button> : <Button onClick={() => setStatus('reactivate')}>Reactivate</Button>)}
      />
      {err && <div className="mb-4"><Alert tone="error">{err}</Alert></div>}
      <p className="mb-6 text-xs text-charcoal-600">Passwords are managed exclusively by Amazon Cognito and are never visible to administrators.</p>
      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <h2 className="mb-3 font-bold">Profile</h2>
          <DefinitionList rows={[
            [t('common.status'), <StatusBadge key="s" entity="user" status={p.status} />],
            ['Country', countryLabel(p.country)], ['Currency', p.preferredCurrency], ['Phone', p.phone], ['Joined', date(p.createdAt)],
            ['Locker', data.locker ? <AdminLink key="l" href={`/admin/lockers/view/?id=${data.locker.lockerId}`}>{data.locker.lockerId}</AdminLink> : '—'],
            ['ID verification', p.identityVerification ? (
              <span key="idv" className="flex flex-wrap items-center gap-2">
                <Badge tone={p.identityVerification.status === 'VERIFIED' ? 'green' : p.identityVerification.status === 'PENDING' ? 'accent' : p.identityVerification.status === 'EXPIRED' ? 'neutral' : 'red'}>{ID_VERIFICATION_STATUS_LABELS[p.identityVerification.status]}</Badge>
                <span className="text-xs text-charcoal-600">{ID_DOCUMENT_LABELS[p.identityVerification.documentType]}{p.identityVerification.expiresOn ? `, expires ${date(p.identityVerification.expiresOn)}` : ''}</span>
                {can('identity:review') && <AdminLink href={`/admin/identity/?id=${p.identityVerification.verificationId}`}>Open</AdminLink>}
              </span>
            ) : 'Not submitted'],
          ]} />
          <h3 className="mb-2 mt-5 text-sm font-bold">Addresses</h3>
          <ul className="space-y-1 text-sm">{data.addresses.map((a) => <li key={a.id}>{a.type}: {a.name}, {a.line1}, {a.city} {a.postalCode}, {countryLabel(a.country)}</li>)}</ul>
        </Card>
        <Card>
          <h2 className="mb-3 font-bold">Internal notes</h2>
          <ul className="mb-4 max-h-60 space-y-2 overflow-y-auto text-sm">
            {data.notes.map((n) => <li key={n.id} className="rounded-lg bg-mist-100 p-2"><p>{n.body}</p><p className="text-xs text-charcoal-600">{n.authorEmail} · {date(n.createdAt, true)}</p></li>)}
          </ul>
          {can('customers:write') && (
            <form onSubmit={async (e) => { e.preventDefault(); await adminApi(`/admin/customers/${p.userId}/notes`, { body: { body: note } }); setNote(''); void reload(); }}>
              <Textarea label="Add note" value={note} onChange={(e) => setNote(e.target.value)} rows={2} required />
              <Button type="submit" variant="secondary" className="mt-2">{t('common.save')}</Button>
            </form>
          )}
        </Card>
      </div>
      {can('expenses:view') && <div className="mt-8"><CustomerCosting userId={p.userId} /></div>}
      {can('rewards:read') && <div className="mt-8"><CustomerCredit userId={p.userId} /></div>}
      <h2 className="mb-3 mt-8 font-bold">Locker items</h2>
      <DataTable head={['Item', t('common.status'), 'Weight', 'Received']}>
        {data.items.map((i) => <tr key={i.id}><Td><AdminLink href={`/admin/lockers/item/?id=${i.id}`}>{i.productName}</AdminLink></Td><Td><StatusBadge entity="lockerItem" status={i.status} /></Td><Td>{weight(i.weightGrams)}</Td><Td>{date(i.receivedAt)}</Td></tr>)}
      </DataTable>
      <div className="mt-8 grid gap-6 xl:grid-cols-2">
        <div>
          <h2 className="mb-3 font-bold">Shopping requests</h2>
          <DataTable head={['Request', t('common.status'), 'Created']}>
            {data.requests.map((r) => <tr key={r.id}><Td><AdminLink href={`/admin/shopping-requests/view/?id=${r.id}`}>{r.requestNumber}</AdminLink></Td><Td><StatusBadge entity="shopping" status={r.status} /></Td><Td>{date(r.createdAt)}</Td></tr>)}
          </DataTable>
        </div>
        <div>
          <h2 className="mb-3 font-bold">Shipments</h2>
          <DataTable head={['Shipment', t('common.status'), 'Created']}>
            {data.shipments.map((s) => <tr key={s.id}><Td><AdminLink href={`/admin/shipments/view/?id=${s.id}`}>{s.shipmentNumber}</AdminLink></Td><Td><StatusBadge entity="shipment" status={s.status} /></Td><Td>{date(s.createdAt)}</Td></tr>)}
          </DataTable>
        </div>
        <div>
          <h2 className="mb-3 font-bold">Quotations & orders</h2>
          <DataTable head={['Ref', t('common.status'), t('common.total')]}>
            {data.quotations.map((q) => <tr key={q.id}><Td>{q.quotationNumber}</Td><Td><StatusBadge entity="quotation" status={q.status} /></Td><Td>{inCurrency(q.totalDisplay, q.displayCurrency)}</Td></tr>)}
            {data.orders.map((o) => <tr key={o.id}><Td>{o.orderNumber} <span className="text-xs text-charcoal-600">{o.transactionType}</span></Td><Td><StatusBadge entity="order" status={o.status} /></Td><Td>{money(o.amount)}</Td></tr>)}
          </DataTable>
        </div>
        <div>
          <h2 className="mb-3 font-bold">Payments & tickets</h2>
          <DataTable head={['Ref', t('common.status'), 'Detail']}>
            {data.payments.map((pm) => <tr key={pm.id}><Td>{pm.paymentId}</Td><Td><StatusBadge entity="payment" status={pm.status} /></Td><Td>{money(pm.amount)}</Td></tr>)}
            {data.tickets.map((tk) => <tr key={tk.id}><Td><AdminLink href={`/admin/support/view/?id=${tk.id}`}>{tk.ticketNumber}</AdminLink></Td><Td><StatusBadge entity="ticket" status={tk.status} /></Td><Td>{tk.subject}</Td></tr>)}
          </DataTable>
        </div>
      </div>
      <h2 className="mb-3 mt-8 font-bold">Audit history</h2>
      <DataTable head={['When', 'Actor', 'Action', 'Entity', 'Before', 'After']}>
        {data.audit.map((a) => <tr key={a.id}><Td>{date(a.timestamp, true)}</Td><Td>{a.actorType} {a.actorEmail ?? ''}</Td><Td>{a.action}</Td><Td>{a.entityType}</Td><Td><JsonDiff value={a.previousValue} /></Td><Td><JsonDiff value={a.newValue} /></Td></tr>)}
      </DataTable>
    </>
  );
}

export default function Page() {
  return <RequirePermission permission="customers:read"><Suspense fallback={<Loading />}><Customer /></Suspense></RequirePermission>;
}
