'use client';

import {
  GST_STATES,
  SUPPORT_CONTACT,
  WALK_IN_PAYMENT_LABELS,
  WALK_IN_PAYMENT_METHODS,
  WALK_IN_QUOTE_DEFAULT_DAYS,
  WALK_IN_SERVICES,
  WALK_IN_SERVICE_TYPES,
  type IndianAddress,
  type WalkInQuote,
  type WalkInQuoteDisplayStatus,
  type WalkInService,
} from '@rootslocker/shared';
import { useState } from 'react';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { Alert, Badge, Button, Card, Checkbox, CopyButton, EmptyState, ErrorState, Input, Loading, PageHeader, Select } from '@/components/ui';
import { t } from '@/i18n';
import { downloadBase64 } from '@/lib/download';
import { date, inr } from '@/lib/format';
import type { PaginatedResult } from '@rootslocker/shared';
import { PHONE_INPUT } from '@/lib/phone';

interface Line { key: number; service: WalkInService; description: string; amount: string }
type AddressForm = Omit<IndianAddress, 'line2'> & { line2: string };

let lineKey = 0;
const blankLine = (service: WalkInService = 'PICKUP_DELIVERY'): Line => ({ key: ++lineKey, service, description: '', amount: '' });
const blankAddress = (): AddressForm => ({ line1: '', line2: '', city: '', stateCode: '32', pincode: '' });
const newRequestId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
const paise = (rupees: string) => Math.round(Number(rupees) * 100);

type StaffQuote = WalkInQuote & { displayStatus: WalkInQuoteDisplayStatus; payUrl: string };
type PaidBy = (typeof WALK_IN_PAYMENT_METHODS)[number];

async function downloadInvoice(id: string) {
  downloadBase64(await adminApi<{ filename: string; contentType: string; contentBase64: string }>(`/admin/walk-in-quotes/${encodeURIComponent(id)}/invoice`));
}

/** A WhatsApp message with the payment link, to the customer's number. */
function whatsappUrl(q: StaffQuote) {
  const number = q.customer.phone.replace(/[^0-9]/g, '');
  const text = `Hello ${q.customer.name.split(/\s+/)[0]}, here is your RootsLocker quote ${q.reference} for ${inr(q.amountInr)} (GST included). Pay online here: ${q.payUrl}`;
  return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
}

function AddressFields({ title, value, onChange }: { title: string; value: AddressForm; onChange: (a: AddressForm) => void }) {
  const set = (k: keyof AddressForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => onChange({ ...value, [k]: e.target.value });
  return (
    <fieldset className="grid gap-3 sm:grid-cols-2">
      <legend className="mb-2 font-semibold">{title}</legend>
      <div className="sm:col-span-2"><Input label="Address line 1" value={value.line1} onChange={set('line1')} required maxLength={200} autoComplete="off" /></div>
      <div className="sm:col-span-2"><Input label="Address line 2" optional value={value.line2} onChange={set('line2')} maxLength={200} autoComplete="off" /></div>
      <Input label="City / town" value={value.city} onChange={set('city')} required maxLength={100} autoComplete="off" />
      <Input label="PIN code" value={value.pincode} onChange={set('pincode')} required inputMode="numeric" pattern="[1-9][0-9]{5}" title="6-digit PIN code" maxLength={6} autoComplete="off" />
      <div className="sm:col-span-2">
        <Select label="State" value={value.stateCode} onChange={set('stateCode')} required>
          {GST_STATES.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
        </Select>
      </div>
    </fieldset>
  );
}

function QuoteForm({ onCreated }: { onCreated: (q: StaffQuote) => void }) {
  const [requestId, setRequestId] = useState(newRequestId);
  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [gstin, setGstin] = useState('');
  const [pickup, setPickup] = useState(blankAddress);
  const [delivery, setDelivery] = useState(blankAddress);
  const [billTo, setBillTo] = useState<'PICKUP' | 'DELIVERY'>('PICKUP');
  const [lines, setLines] = useState<Line[]>([blankLine()]);
  const [pricesIncludeGst, setPricesIncludeGst] = useState(true);
  const [validDays, setValidDays] = useState(String(WALK_IN_QUOTE_DEFAULT_DAYS));
  const [sendEmail, setSendEmail] = useState(true);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const patch = (key: number, p: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));
  const entered = lines.reduce((s, l) => s + (Number(l.amount) > 0 ? paise(l.amount) : 0), 0);

  function reset() {
    setRequestId(newRequestId());
    setCustomerName(''); setPhone(''); setEmail(''); setGstin('');
    setPickup(blankAddress()); setDelivery(blankAddress()); setBillTo('PICKUP');
    setLines([blankLine()]); setPricesIncludeGst(true); setValidDays(String(WALK_IN_QUOTE_DEFAULT_DAYS)); setSendEmail(true);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(undefined);
    const addr = (a: AddressForm) => ({ ...a, line2: a.line2.trim() || undefined });
    try {
      const q = await adminApi<StaffQuote>('/admin/walk-in-quotes', {
        body: {
          requestId,
          customerName: customerName.trim(),
          phone: phone.trim(),
          email: email.trim() || undefined,
          gstin: gstin.trim() || undefined,
          pickup: addr(pickup),
          delivery: addr(delivery),
          billTo,
          lines: lines.map((l) => ({ service: l.service, description: l.description.trim() || undefined, amountInr: paise(l.amount) })),
          pricesIncludeGst,
          validDays: Number(validDays) || WALK_IN_QUOTE_DEFAULT_DAYS,
          sendEmail: sendEmail && !!email.trim(),
        },
      });
      reset();
      onCreated(q);
    } catch (err) {
      setError(errorText(err));
    } finally { setBusy(false); }
  }

  return (
    <form className="space-y-6" onSubmit={submit}>
      <Card>
        <h2 className="mb-3 font-bold">Customer</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2"><Input label="Customer name" value={customerName} onChange={(e) => setCustomerName(e.target.value)} required maxLength={120} autoComplete="off" /></div>
          <Input label="Phone" {...PHONE_INPUT} value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="off" required />
          <Input label="Email" optional type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} autoComplete="off" />
          <Input label="Customer GSTIN" optional hint="Only for a GST-registered business. It must be registered in the state of the billing address." value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} maxLength={15} autoComplete="off" />
        </div>
      </Card>
      <Card>
        <div className="grid gap-8 lg:grid-cols-2">
          <AddressFields title="Pickup address" value={pickup} onChange={setPickup} />
          <AddressFields title="Delivery address" value={delivery} onChange={setDelivery} />
        </div>
        <div className="mt-6 max-w-md">
          <Select label="Bill the customer at" hint="The address printed on the invoice. Its state decides CGST + SGST or IGST." value={billTo} onChange={(e) => setBillTo(e.target.value as 'PICKUP' | 'DELIVERY')}>
            <option value="PICKUP">Pickup address (sender pays)</option>
            <option value="DELIVERY">Delivery address (recipient pays)</option>
          </Select>
        </div>
      </Card>
      <Card>
        <h2 className="mb-3 font-bold">Charges</h2>
        <div className="space-y-3">
          {lines.map((l) => (
            <div key={l.key} className="grid items-end gap-3 sm:grid-cols-[14rem_1fr_9rem_auto]">
              <Select label="Service" value={l.service} onChange={(e) => patch(l.key, { service: e.target.value as WalkInService })}>
                {WALK_IN_SERVICE_TYPES.map((s) => <option key={s} value={s}>{WALK_IN_SERVICES[s].label}</option>)}
              </Select>
              <Input label="Description on invoice" optional placeholder={WALK_IN_SERVICES[l.service].label} value={l.description} onChange={(e) => patch(l.key, { description: e.target.value })} maxLength={120} />
              <Input label="Amount (₹)" type="number" min="0.01" step="0.01" inputMode="decimal" value={l.amount} onChange={(e) => patch(l.key, { amount: e.target.value })} required />
              <Button type="button" variant="secondary" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} aria-label="Remove charge">Remove</Button>
            </div>
          ))}
          <Button type="button" variant="secondary" onClick={() => setLines((ls) => [...ls, blankLine('DOMESTIC_SHIPPING')])} disabled={lines.length >= 20}>Add charge</Button>
        </div>
        <div className="mt-4 space-y-2">
          <Checkbox label="The amounts include GST (GST is taken out of them). Untick to add GST on top." checked={pricesIncludeGst} onChange={(e) => setPricesIncludeGst(e.target.checked)} />
          <p className="text-sm text-charcoal-600">Entered: <span className="font-semibold">{inr(entered)}</span>{pricesIncludeGst ? ' (invoice total)' : ' plus GST'}</p>
        </div>
      </Card>
      <Card>
        <h2 className="mb-3 font-bold">Payment link</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Valid for (days)" type="number" min="1" max="30" step="1" value={validDays} onChange={(e) => setValidDays(e.target.value)} required hint="The link stops working at the end of the last day (India time)." />
          <div className="sm:pt-7">
            <Checkbox label={email.trim() ? `E-mail the quote and payment link to ${email.trim()}` : 'E-mail the payment link (add the customer’s e-mail above)'} checked={sendEmail && !!email.trim()} disabled={!email.trim()} onChange={(e) => setSendEmail(e.target.checked)} />
          </div>
        </div>
        <p className="mt-3 text-sm text-charcoal-600">The customer pays online (card, UPI, net banking) from the link. The GST invoice is issued when they pay, e-mailed to them, and they can download it from the same page. If they pay you in person, record the payment in the list below.</p>
      </Card>
      {error && <Alert tone="error">{error}</Alert>}
      <Button type="submit" loading={busy}>Create quote and payment link</Button>
    </form>
  );
}

const STATUS_TONE: Record<WalkInQuoteDisplayStatus, 'neutral' | 'accent' | 'green'> = { AWAITING_PAYMENT: 'accent', PAID: 'green', CANCELLED: 'neutral', EXPIRED: 'neutral' };
const STATUS_LABEL: Record<WalkInQuoteDisplayStatus, string> = { AWAITING_PAYMENT: 'Awaiting payment', PAID: 'Paid', CANCELLED: 'Cancelled', EXPIRED: 'Expired' };

/** Share the link: copy it, send it on WhatsApp, or e-mail it (again). */
function ShareLink({ q, onChange }: { q: StaffQuote; onChange: (q: StaffQuote) => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: 'success' | 'error'; text: string }>();
  async function resend() {
    setBusy(true); setNote(undefined);
    try {
      const saved = await adminApi<StaffQuote>(`/admin/walk-in-quotes/${encodeURIComponent(q.id)}/send`, { body: {} });
      onChange(saved);
      setNote({ tone: 'success', text: `Sent to ${saved.customer.email}.` });
    } catch (err) { setNote({ tone: 'error', text: errorText(err) }); } finally { setBusy(false); }
  }
  return (
    <div className="space-y-2">
      <p className="break-all rounded-lg bg-mist-100 px-3 py-2 font-mono text-xs">{q.payUrl}</p>
      <div className="flex flex-wrap gap-2">
        <CopyButton value={q.payUrl} label="Copy link" />
        <a className="inline-flex items-center rounded-full border border-charcoal-900/15 px-5 py-2.5 text-sm font-semibold hover:bg-mist-100" href={whatsappUrl(q)} target="_blank" rel="noopener noreferrer">Send on WhatsApp</a>
        {q.customer.email && <Button variant="secondary" loading={busy} onClick={() => void resend()}>E-mail link again</Button>}
      </div>
      {note && <Alert tone={note.tone}>{note.text}</Alert>}
    </div>
  );
}

/** Staff took the money in person: record it, which issues the invoice. */
function RecordPayment({ q, onChange }: { q: StaffQuote; onChange: (q: StaffQuote) => void }) {
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState<PaidBy>('CASH');
  const [reference, setReference] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (!open) return <Button variant="secondary" onClick={() => setOpen(true)}>Record payment</Button>;
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(undefined);
    try {
      onChange(await adminApi<StaffQuote>(`/admin/walk-in-quotes/${encodeURIComponent(q.id)}/record-payment`, { body: { method, reference: reference.trim() || undefined } }));
      setOpen(false);
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={save} className="grid gap-3 rounded-xl border border-charcoal-900/10 p-3 sm:grid-cols-[10rem_1fr_auto_auto] sm:items-end">
      <Select label="Paid by" value={method} onChange={(e) => setMethod(e.target.value as PaidBy)}>
        {WALK_IN_PAYMENT_METHODS.map((m) => <option key={m} value={m}>{WALK_IN_PAYMENT_LABELS[m]}</option>)}
      </Select>
      <Input label="Reference" optional value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} autoComplete="off" />
      <Button type="submit" loading={busy}>Record {inr(q.amountInr)} and issue invoice</Button>
      <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
      {error && <div className="sm:col-span-4"><Alert tone="error">{error}</Alert></div>}
    </form>
  );
}

function QuoteCard({ q, canWrite, onChange, onError }: { q: StaffQuote; canWrite: boolean; onChange: (q: StaffQuote) => void; onError: (e: string) => void }) {
  const [busy, setBusy] = useState(false);
  async function cancel() {
    setBusy(true);
    try { onChange(await adminApi<StaffQuote>(`/admin/walk-in-quotes/${encodeURIComponent(q.id)}/cancel`, { body: {} })); } catch (err) { onError(errorText(err)); } finally { setBusy(false); }
  }
  const unpaid = q.displayStatus === 'AWAITING_PAYMENT';
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-mono font-semibold">{q.reference} <Badge tone={STATUS_TONE[q.displayStatus]}>{STATUS_LABEL[q.displayStatus]}</Badge></p>
          <p className="text-sm">{q.customer.name} · {q.customer.phone}{q.customer.email ? ` · ${q.customer.email}` : ''}</p>
          <p className="text-xs text-charcoal-600">{q.pickup.city} → {q.delivery.city} · {q.lines.map((l) => l.description || WALK_IN_SERVICES[l.service].label).join(', ')}</p>
          <p className="text-xs text-charcoal-600">Created {date(q.createdAt)} by {q.createdBy} · {unpaid ? `link valid until ${date(q.validUntil)}` : q.payment ? `paid ${date(q.payment.paidAt)} (${WALK_IN_PAYMENT_LABELS[q.payment.method]}${q.payment.recordedBy ? `, recorded by ${q.payment.recordedBy}` : ''})` : ''}</p>
        </div>
        <div className="text-right">
          <p className="text-lg font-bold">{inr(q.amountInr)}</p>
          <p className="text-xs text-charcoal-600">GST {inr(q.tax.totals.cgst + q.tax.totals.sgst + q.tax.totals.igst)} included</p>
        </div>
      </div>
      {unpaid && canWrite && <div className="mt-4 space-y-3"><ShareLink q={q} onChange={onChange} /><div className="flex flex-wrap gap-2"><RecordPayment q={q} onChange={onChange} /><Button variant="ghost" loading={busy} onClick={() => void cancel()}>Cancel quote</Button></div></div>}
      {q.status === 'PAID' && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {q.invoiceNumber ? <span className="text-sm">Invoice <span className="font-mono font-semibold">{q.invoiceNumber}</span>{q.invoiceEmailedTo?.length ? ` · e-mailed to ${q.invoiceEmailedTo[0]}` : ''}</span> : <span className="text-sm text-charcoal-600">Invoice not issued yet</span>}
          <Button variant="secondary" onClick={() => { downloadInvoice(q.id).catch((err) => onError(errorText(err))); }}>{q.invoiceNumber ? 'Invoice PDF' : 'Issue invoice'}</Button>
        </div>
      )}
    </Card>
  );
}

const FILTERS: Array<[string, string]> = [['', 'All'], ['AWAITING_PAYMENT', 'Awaiting payment'], ['PAID', 'Paid'], ['CANCELLED', 'Cancelled']];

function QuoteList({ canWrite, created }: { canWrite: boolean; created?: StaffQuote }) {
  const [status, setStatus] = useState('');
  const [cursor, setCursor] = useState<string>();
  const [changed, setChanged] = useState<Record<string, StaffQuote>>({});
  const [error, setError] = useState<string>();
  const qs = new URLSearchParams({ limit: '20', ...(status ? { status } : {}), ...(cursor ? { cursor } : {}), ...(created ? { v: created.id } : {}) });
  const { data, error: loadError, loading, reload } = useAdminApi<PaginatedResult<StaffQuote>>(`/admin/walk-in-quotes?${qs}`);
  const items = (data?.items ?? []).map((q) => changed[q.id] ?? q);
  return (
    <div className="space-y-4">
      <div className="max-w-xs">
        <Select label="Show" value={status} onChange={(e) => { setCursor(undefined); setStatus(e.target.value); }}>
          {FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
      </div>
      {error && <Alert tone="error">{error}</Alert>}
      {loading ? <Loading /> : loadError ? <ErrorState error={loadError} onRetry={reload} /> : !items.length ? <EmptyState title="No quotes yet" /> : (
        <>
          {items.map((q) => <QuoteCard key={q.id} q={q} canWrite={canWrite} onChange={(s) => setChanged((c) => ({ ...c, [s.id]: s }))} onError={setError} />)}
          <div className="flex gap-2">
            {cursor && <Button variant="secondary" onClick={() => setCursor(undefined)}>« First page</Button>}
            {data?.nextCursor && <Button variant="secondary" onClick={() => setCursor(data.nextCursor)}>Next »</Button>}
          </div>
        </>
      )}
    </div>
  );
}

export default function WalkInQuotes() {
  const { can } = useAdmin();
  const [created, setCreated] = useState<StaffQuote>();
  const canWrite = can('invoices:create_walk_in');
  return (
    <RequirePermission permission={['invoices:create_walk_in', 'payments:read']}>
      <PageHeader title={t('admin.nav.walkInQuotes')} intro="A quote with a payment link for a customer who may not have an account: pickup and delivery, or shipping within India. The GST invoice is issued when the customer pays." />
      {created && (
        <div className="mb-6">
          <Alert tone="success" title={`Quote ${created.reference} created · ${inr(created.amountInr)}`}>
            <p className="mb-2">Share the payment link with {created.customer.name}. Customers with questions can write to {SUPPORT_CONTACT.email}.</p>
            <ShareLink q={created} onChange={setCreated} />
          </Alert>
        </div>
      )}
      {canWrite && <QuoteForm onCreated={(q) => { setCreated(q); window.scrollTo({ top: 0 }); }} />}
      <h2 className="mb-3 mt-10 text-lg font-bold">Walk-in quotes</h2>
      <QuoteList canWrite={canWrite} created={created} />
    </RequirePermission>
  );
}
