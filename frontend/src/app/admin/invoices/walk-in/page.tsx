'use client';

import {
  GST_STATES,
  WALK_IN_PAYMENT_LABELS,
  WALK_IN_PAYMENT_METHODS,
  WALK_IN_SERVICES,
  WALK_IN_SERVICE_TYPES,
  formatIndianAddress,
  type IndianAddress,
  type Invoice,
  type WalkInPaymentMethod,
  type WalkInService,
} from '@rootslocker/shared';
import { useState } from 'react';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { StatusFilteredList, adminApi, errorText } from '@/components/admin/common';
import { Alert, Button, Card, Checkbox, Input, PageHeader, Select, Td } from '@/components/ui';
import { t } from '@/i18n';
import { downloadBase64 } from '@/lib/download';
import { date, inr } from '@/lib/format';
import { PHONE_INPUT } from '@/lib/phone';

interface Line { key: number; service: WalkInService; description: string; amount: string }
type AddressForm = Omit<IndianAddress, 'line2'> & { line2: string };

let lineKey = 0;
const blankLine = (service: WalkInService = 'PICKUP_DELIVERY'): Line => ({ key: ++lineKey, service, description: '', amount: '' });
const blankAddress = (): AddressForm => ({ line1: '', line2: '', city: '', stateCode: '32', pincode: '' });
const newRequestId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
const paise = (rupees: string) => Math.round(Number(rupees) * 100);

async function downloadPdf(id: string) {
  downloadBase64(await adminApi<{ filename: string; contentType: string; contentBase64: string }>(`/admin/walk-in-invoices/${encodeURIComponent(id)}/pdf`));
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

function WalkInForm({ onIssued }: { onIssued: (inv: Invoice) => void }) {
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
  const [paymentMethod, setPaymentMethod] = useState<WalkInPaymentMethod>('CASH');
  const [paymentReference, setPaymentReference] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const patch = (key: number, p: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...p } : l)));
  const entered = lines.reduce((s, l) => s + (Number(l.amount) > 0 ? paise(l.amount) : 0), 0);

  function reset() {
    setRequestId(newRequestId());
    setCustomerName(''); setPhone(''); setEmail(''); setGstin('');
    setPickup(blankAddress()); setDelivery(blankAddress()); setBillTo('PICKUP');
    setLines([blankLine()]); setPricesIncludeGst(true); setPaymentMethod('CASH'); setPaymentReference('');
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setError(undefined);
    const addr = (a: AddressForm) => ({ ...a, line2: a.line2.trim() || undefined });
    try {
      const inv = await adminApi<Invoice>('/admin/walk-in-invoices', {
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
          paymentMethod,
          paymentReference: paymentReference.trim() || undefined,
        },
      });
      reset();
      onIssued(inv);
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
        <h2 className="mb-3 font-bold">Payment received</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label="Paid by" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as WalkInPaymentMethod)}>
            {WALK_IN_PAYMENT_METHODS.map((m) => <option key={m} value={m}>{WALK_IN_PAYMENT_LABELS[m]}</option>)}
          </Select>
          <Input label="Payment reference" optional hint="UPI or bank reference, last digits of the card" value={paymentReference} onChange={(e) => setPaymentReference(e.target.value)} maxLength={80} autoComplete="off" />
        </div>
      </Card>
      <Alert tone="warning">An issued invoice takes the next GST invoice number and cannot be edited or deleted. Check the details before you issue it.</Alert>
      {error && <Alert tone="error">{error}</Alert>}
      <Button type="submit" loading={busy}>Issue invoice</Button>
    </form>
  );
}

export default function WalkInInvoices() {
  const { can } = useAdmin();
  const [issued, setIssued] = useState<Invoice>();
  const [listKey, setListKey] = useState(0);
  const [error, setError] = useState<string>();
  async function download(id: string) {
    setError(undefined);
    try { await downloadPdf(id); } catch (err) { setError(errorText(err)); }
  }
  return (
    <RequirePermission permission={['invoices:create_walk_in', 'payments:read']}>
      <PageHeader title={t('admin.nav.walkInInvoice')} intro="A GST invoice for a customer who may not have an account: pickup and delivery, or shipping within India. Numbered with the other domestic invoices." />
      {issued && (
        <div className="mb-6">
          <Alert tone="success" title={`Invoice ${issued.invoiceNumber} issued`}>
            <p>{issued.customer.name} · {inr(issued.totals.total)} · {issued.walkIn?.reference}</p>
            <div className="mt-2"><Button variant="secondary" onClick={() => void download(issued.id)}>Download PDF</Button></div>
          </Alert>
        </div>
      )}
      {error && <div className="mb-4"><Alert tone="error">{error}</Alert></div>}
      {can('invoices:create_walk_in') && <WalkInForm onIssued={(inv) => { setIssued(inv); setListKey((k) => k + 1); void download(inv.id); window.scrollTo({ top: 0 }); }} />}
      <h2 className="mb-3 mt-10 text-lg font-bold">Walk-in invoices</h2>
      <StatusFilteredList<Invoice>
        key={listKey}
        basePath="/admin/walk-in-invoices"
        head={['Invoice', 'Date', 'Customer', 'Pickup → delivery', 'GST', 'Total', '']}
        row={(i) => (
          <>
            <Td><span className="font-mono font-semibold">{i.invoiceNumber}</span><span className="block text-xs text-charcoal-600">{i.walkIn?.reference}</span></Td>
            <Td>{date(i.issuedAt)}</Td>
            <Td>{i.customer.name}<span className="block text-xs text-charcoal-600">{i.customer.phone}</span></Td>
            <Td><span className="text-xs">{i.walkIn ? `${formatIndianAddress(i.walkIn.pickup)} → ${formatIndianAddress(i.walkIn.delivery)}` : ''}</span></Td>
            <Td>{inr(i.totals.cgst + i.totals.sgst + i.totals.igst)}</Td>
            <Td>{inr(i.totals.total)}</Td>
            <Td><Button variant="secondary" onClick={() => void download(i.id)} aria-label={`Download ${i.invoiceNumber}`}>PDF</Button></Td>
          </>
        )}
      />
    </RequirePermission>
  );
}
