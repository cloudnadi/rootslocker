'use client';

import { CURRENCIES, ID_DOCUMENT_LABELS, ID_VERIFICATION_STATUS_LABELS, countryLabel } from '@rootslocker/shared';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import type { Address, AuditLogEntry, CustomerNote, Locker, LockerItem, Order, Payment, Quotation, Shipment, ShoppingRequest, SupportTicket, UserProfile } from '@rootslocker/shared';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { AdminLink, JsonDiff, adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { CustomerCosting } from '@/components/admin/CustomerCosting';
import { CustomerCredit } from '@/components/admin/CustomerCredit';
import { DeactivateCustomer } from '@/components/admin/DeactivateCustomer';
import { quotationHref } from '@/components/admin/quotation-links';
import { QuotationPdfButton, listOffersPdf } from '@/components/admin/QuotationPdfButton';
import { AddressForm } from '@/components/account/AddressForm';
import { Alert, Badge, Button, Card, DataTable, DefinitionList, ErrorState, Input, Loading, PageHeader, Select, StatusBadge, Td, Textarea } from '@/components/ui';
import { CountrySelect } from '@/components/ui/CountrySelect';
import { t } from '@/i18n';
import { date, inCurrency, money, weight } from '@/lib/format';
import { PHONE_INPUT } from '@/lib/phone';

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
  const [editing, setEditing] = useState(false);
  const [info, setInfo] = useState<string>();
  const [deactivating, setDeactivating] = useState(false);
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

  async function reactivateAccount() {
    const reason = prompt(t('admin.customers.reactivatePrompt'));
    if (!reason) return;
    setErr(undefined);
    setInfo(undefined);
    try {
      await adminApi(`/admin/customers/${p.userId}/reactivate-account`, { body: { reason } });
      setInfo(t('admin.customers.reactivated'));
      void reload();
    } catch (e) {
      setErr(errorText(e));
    }
  }

  async function sendTemporaryPassword() {
    if (!window.confirm(t('admin.customers.confirmPassword', { email: p.email }))) return;
    setErr(undefined);
    setInfo(undefined);
    try {
      await adminApi(`/admin/customers/${p.userId}/temporary-password`, { body: {} });
      setInfo(t('admin.customers.passwordSent', { email: p.email }));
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
        actions={
          p.status === 'DEACTIVATED'
            ? can('customers:deactivate') && <Button onClick={() => void reactivateAccount()}>{t('admin.customers.reactivate')}</Button>
            : (
              <div className="flex flex-wrap gap-2">
                {can('customers:write') && (p.status === 'ACTIVE' ? <Button variant="secondary" onClick={() => setStatus('suspend')}>Suspend account</Button> : <Button onClick={() => setStatus('reactivate')}>Reactivate</Button>)}
                {can('customers:deactivate') && !deactivating && <Button variant="danger" onClick={() => { setInfo(undefined); setDeactivating(true); }}>{t('admin.customers.deactivate')}</Button>}
              </div>
            )
        }
      />
      {p.status === 'DEACTIVATED' && p.deactivation && (
        <div className="mb-4">
          <Alert tone="warning">
            {t('admin.customers.deactivatedBanner', {
              by: p.deactivation.by === 'CUSTOMER' ? t('admin.customers.byCustomer') : t('admin.customers.byStaff', { staff: p.deactivation.staffEmail ?? p.deactivation.staffId }),
              date: date(p.deactivation.at, true),
            })}
            {p.deactivation.reason ? ` Reason: ${p.deactivation.reason}` : ''}
          </Alert>
        </div>
      )}
      {deactivating && p.status !== 'DEACTIVATED' && (
        <div className="mb-6">
          <DeactivateCustomer userId={p.userId} onDone={(done) => { setDeactivating(false); if (done) { setInfo(t('admin.customers.deactivated')); void reload(); } }} />
        </div>
      )}
      {err && <div className="mb-4"><Alert tone="error">{err}</Alert></div>}
      {info && <div className="mb-4" role="status"><Alert tone="success">{info}</Alert></div>}
      <p className="mb-6 text-xs text-charcoal-600">Passwords are managed exclusively by Amazon Cognito and are never visible to administrators.</p>
      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="font-bold">Profile</h2>
            {!editing && (
              <div className="flex flex-wrap justify-end gap-2">
                {p.registeredByStaff && p.status === 'ACTIVE' && can('customers:register') && <Button variant="secondary" onClick={() => void sendTemporaryPassword()}>{t('admin.customers.sendPassword')}</Button>}
                {can('customers:edit_profile') && <Button variant="secondary" onClick={() => setEditing(true)}>Edit details</Button>}
              </div>
            )}
          </div>
          {editing ? <EditProfile profile={p} onDone={(saved) => { setEditing(false); if (saved) void reload(); }} /> : <DefinitionList rows={[
            [t('common.status'), <StatusBadge key="s" entity="user" status={p.status} />],
            ['Country', countryLabel(p.country)], ['Currency', p.preferredCurrency], ['Phone', contactPhone(p, data.addresses)], ...(p.whatsappNumber ? [['WhatsApp', p.whatsappNumber] as [string, React.ReactNode]] : []), ['Joined', date(p.createdAt)],
            ...(p.registeredByStaff ? [[t('admin.customers.registeredBy'), (
              <span key="rbs">{p.registeredByStaff.staffEmail ?? p.registeredByStaff.staffId}, {date(p.registeredByStaff.at)}</span>
            )] as [string, React.ReactNode]] : []),
            ['Locker', data.locker ? <AdminLink key="l" href={`/admin/lockers/view/?id=${data.locker.lockerId}`}>{data.locker.lockerId}</AdminLink> : '—'],
            ['ID verification', p.identityVerification ? (
              <span key="idv" className="flex flex-wrap items-center gap-2">
                <Badge tone={p.identityVerification.status === 'VERIFIED' ? 'green' : p.identityVerification.status === 'PENDING' ? 'accent' : p.identityVerification.status === 'EXPIRED' ? 'neutral' : 'red'}>{ID_VERIFICATION_STATUS_LABELS[p.identityVerification.status]}</Badge>
                <span className="text-xs text-charcoal-600">{ID_DOCUMENT_LABELS[p.identityVerification.documentType]}{p.identityVerification.expiresOn ? `, expires ${date(p.identityVerification.expiresOn)}` : ''}</span>
                {can('identity:review') && <AdminLink href={`/admin/identity/?id=${p.identityVerification.verificationId}`}>Open</AdminLink>}
              </span>
            ) : 'Not submitted'],
          ]} />}
          <Addresses profile={p} addresses={data.addresses} canEdit={can('customers:edit_profile')} onChanged={() => void reload()} />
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
            {data.quotations.map((q) => <tr key={q.id}><Td>{can('quotations:write') ? <AdminLink href={quotationHref(q.id)}>{q.quotationNumber}</AdminLink> : q.quotationNumber}{can('quotations:write') && listOffersPdf(q) && <span className="mt-1 block"><QuotationPdfButton id={q.id} quotationNumber={q.quotationNumber} /></span>}</Td><Td><StatusBadge entity="quotation" status={q.status} /></Td><Td>{inCurrency(q.totalDisplay, q.displayCurrency)}</Td></tr>)}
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

/** The profile phone, or for an older account without one, the billing address's number (always set). */
function contactPhone(p: UserProfile, addresses: Address[]) {
  if (p.phone?.trim()) return p.phone;
  const billing = addresses.find((a) => a.type === 'BILLING' && a.isDefault) ?? addresses.find((a) => a.type === 'BILLING');
  return billing?.phone ? <span key="ph">{billing.phone} <span className="text-xs text-charcoal-600">(billing address)</span></span> : '—';
}

/** The customer's addresses with their phone numbers. Staff with customers:edit_profile can add, correct or remove one, with a reason. */
function Addresses({ profile, addresses, canEdit, onChanged }: { profile: UserProfile; addresses: Address[]; canEdit: boolean; onChanged: () => void }) {
  const [editing, setEditing] = useState<Address | 'new' | null>(null);
  const [error, setError] = useState<string>();
  const base = `/admin/customers/${profile.userId}/addresses`;
  const save = (body: Record<string, unknown>, initial?: Address) =>
    adminApi<Address>(initial ? `${base}/${initial.id}` : base, { method: initial ? 'PATCH' : 'POST', body });

  async function remove(a: Address) {
    const reason = prompt('Reason to delete this address (recorded in the audit log):');
    if (!reason) return;
    try {
      await adminApi(`${base}/${a.id}/delete`, { body: { reason } });
      onChanged();
    } catch (e) {
      setError(errorText(e));
    }
  }

  const done = () => { setEditing(null); setError(undefined); onChanged(); };
  return (
    <>
      <div className="mb-2 mt-5 flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold">Addresses</h3>
        {canEdit && !editing && <Button variant="secondary" onClick={() => setEditing('new')}>Add address</Button>}
      </div>
      {error && <div className="mb-2"><Alert tone="error">{error}</Alert></div>}
      {editing ? (
        <AddressForm
          key={editing === 'new' ? 'new' : editing.id}
          defaultCountry={profile.country}
          initial={editing === 'new' ? undefined : editing}
          hasBilling={addresses.some((a) => a.type === 'BILLING')}
          save={save}
          reasonLabel="Reason (recorded in the audit log)"
          onSaved={done}
          onCancel={() => setEditing(null)}
        />
      ) : (
        <ul className="space-y-2 text-sm">
          {addresses.map((a) => (
            <li key={a.id} className="flex flex-wrap items-start justify-between gap-2">
              <span>
                <span className="font-semibold">{a.type}{a.isDefault && a.type !== 'BILLING' ? ' (default)' : ''}:</span> {a.name}, {a.line1}{a.line2 ? `, ${a.line2}` : ''}, {a.city} {a.region} {a.postalCode}, {countryLabel(a.country)}
                <span className="block text-charcoal-600">{a.phone}</span>
              </span>
              {canEdit && (
                <span className="flex gap-2">
                  <Button variant="ghost" onClick={() => setEditing(a)}>Edit</Button>
                  {a.type !== 'BILLING' && <Button variant="ghost" onClick={() => void remove(a)}>Delete</Button>}
                </span>
              )}
            </li>
          ))}
          {!addresses.length && <li className="text-charcoal-600">No addresses yet.</li>}
        </ul>
      )}
    </>
  );
}

/** Staff correct a customer's details with a reason (audited). This can change a name the customer can't, because an ID check locks it. */
function EditProfile({ profile, onDone }: { profile: UserProfile; onDone: (saved: boolean) => void }) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const idLocked = !!profile.identityVerification && !['REJECTED', 'EXPIRED'].includes(profile.identityVerification.status);

  async function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(undefined);
    try {
      await adminApi(`/admin/customers/${profile.userId}/profile`, {
        method: 'PATCH',
        body: { fullName: f.get('fullName'), phone: f.get('phone'), whatsappNumber: f.get('whatsappNumber'), country: f.get('country'), preferredCurrency: f.get('currency'), reason: f.get('reason') },
      });
      onDone(true);
    } catch (e2) {
      setError(errorText(e2));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="grid gap-4 sm:grid-cols-2">
      {error && <div className="sm:col-span-2"><Alert tone="error">{error}</Alert></div>}
      <Input name="fullName" label={t('auth.fullName')} defaultValue={profile.fullName} required hint={idLocked ? 'The customer can\'t change this while their ID is pending or verified. Check it against the ID.' : undefined} />
      <Input name="phone" {...PHONE_INPUT} label={t('auth.phone')} defaultValue={profile.phone} required />
      <Input name="whatsappNumber" {...PHONE_INPUT} autoComplete="off" label={t('profile.whatsappNumber')} hint={t('profile.whatsappNumberHint')} defaultValue={profile.whatsappNumber} optional />
      <CountrySelect residence name="country" label={t('auth.country')} defaultValue={profile.country} />
      <Select name="currency" label={t('auth.currency')} defaultValue={profile.preferredCurrency}>
        {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
      </Select>
      <div className="sm:col-span-2"><Textarea name="reason" label="Reason (recorded in the audit log)" rows={2} required /></div>
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" disabled={busy}>{t('common.save')}</Button>
        <Button type="button" variant="secondary" onClick={() => onDone(false)}>{t('common.cancel')}</Button>
      </div>
    </form>
  );
}

export default function Page() {
  return <RequirePermission permission="customers:read"><Suspense fallback={<Loading />}><Customer /></Suspense></RequirePermission>;
}
