'use client';

import { SHOPPING_REQUEST_STATUSES, SHOPPING_REQUEST_TRANSITIONS, type AuditLogEntry, type Quotation, type ShoppingRequest, countryLabel, purchaseEntriesOf, purchaseTotalOf } from '@rootslocker/shared';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { JobCosting } from '@/components/admin/JobCosting';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { AdminShipCheck } from '@/components/admin/AdminShipCheck';
import { QuotationBuilder } from '@/components/admin/QuotationBuilder';
import { quotationHref } from '@/components/admin/quotation-links';
import { AdminLink, JsonDiff, adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { Alert, Button, Card, Checkbox, DataTable, DefinitionList, ErrorState, Input, LinkButton, Loading, PageHeader, Select, StatusBadge, Td, Textarea } from '@/components/ui';
import { uploadToPresignedUrl } from '@/lib/api';
import { t } from '@/i18n';
import { date, inCurrency, inr, money } from '@/lib/format';
import { RawImage } from '@/components/ui/RawImage';

type Detail = Omit<ShoppingRequest, "purchaseDocuments"> & {
  customer?: { userId: string; fullName: string; email: string; country: string; lockerId?: string; preferredCurrency: string };
  quotations: Quotation[];
  referenceImages: { itemId: string; url: string }[];
  purchaseDocuments: { id: string; kind: 'INVOICE' | 'PHOTO'; contentType: string; uploadedAt: string; url: string }[];
  /** Product price on the approved quotation (paise). */
  quotedProductInr?: number;
  audit: AuditLogEntry[];
};

/** After purchase: the shop's invoices and photos (shown to the customer) and the shop bill against the quote. */
function PurchaseCard({ r, onDone, onMessage }: { r: Detail; onDone: () => void; onMessage: (m: { tone: 'success' | 'error'; text: string }) => void }) {
  const [busy, setBusy] = useState(false);
  const base = `/admin/shopping-requests/${r.id}`;
  const a = r.priceAdjustment;
  async function upload(kind: 'INVOICE' | 'PHOTO', files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    try {
      for (const file of Array.from(files)) {
        const up = await adminApi<{ documentId: string; key: string; url: string; method: 'PUT'; headers: Record<string, string> }>(`${base}/purchase-documents/presign`, { body: { kind, contentType: file.type, contentLength: file.size } });
        await uploadToPresignedUrl(up, file);
        await adminApi(`${base}/purchase-documents`, { body: { documentId: up.documentId, kind, key: up.key } });
      }
      onMessage({ tone: 'success', text: kind === 'INVOICE' ? 'Invoice added. The customer can see it on their request.' : 'Photos added. The customer can see them on their request.' });
      onDone();
    } catch (err) {
      onMessage({ tone: 'error', text: errorText(err) });
    } finally {
      setBusy(false);
    }
  }
  async function remove(id: string) {
    try {
      await adminApi(`${base}/purchase-documents/${id}`, { method: 'DELETE' });
      onDone();
    } catch (err) {
      onMessage({ tone: 'error', text: errorText(err) });
    }
  }
  const docs = (kind: 'INVOICE' | 'PHOTO') => r.purchaseDocuments.filter((d) => d.kind === kind);
  return (
    <Card>
      <h2 className="font-bold">Purchase &amp; shop bill</h2>
      <p className="mt-1 text-sm text-charcoal-600">Upload the shop invoices (issued to RootsLocker, GST included) and photos of what you bought: the customer sees them on their request. Enter the total of the shop bills: the difference from the quoted product price is added to or deducted from the customer&apos;s final bill (their next shipping quotation for these items).</p>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        {(['INVOICE', 'PHOTO'] as const).map((kind) => (
          <div key={kind}>
            <h3 className="text-sm font-semibold">{kind === 'INVOICE' ? 'Shop invoices' : 'Photos of purchased items'}</h3>
            <ul className="mt-2 space-y-1 text-sm">
              {docs(kind).map((d) => (
                <li key={d.id} className="flex items-center gap-2">
                  {d.contentType.startsWith('image/') ? <a href={d.url} target="_blank" rel="noopener noreferrer"><RawImage src={d.url} alt="" className="h-14 w-14 rounded object-cover" /></a> : <a className="underline" href={d.url} target="_blank" rel="noopener noreferrer">PDF · {date(d.uploadedAt, true)}</a>}
                  <Button variant="ghost" onClick={() => void remove(d.id)}>Remove</Button>
                </li>
              ))}
              {!docs(kind).length && <li className="text-charcoal-600">None yet</li>}
            </ul>
            <label className="mt-2 block text-sm">
              <span className="sr-only">{kind === 'INVOICE' ? 'Add shop invoice' : 'Add photos'}</span>
              <input type="file" multiple accept={kind === 'INVOICE' ? 'application/pdf,image/jpeg,image/png,image/webp' : 'image/jpeg,image/png,image/webp'} disabled={busy} onChange={(e) => void upload(kind, e.currentTarget.files)} aria-label={kind === 'INVOICE' ? 'Add shop invoice' : 'Add photos'} />
            </label>
          </div>
        ))}
      </div>
      <form className="mt-5 grid gap-3 md:grid-cols-3 md:items-end" onSubmit={async (e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        try {
          await adminApi(`${base}/actual-price`, { method: 'PUT', body: { actualProductInr: Math.round(Number(f.get('actual')) * 100), customerApprovedOverage: f.get('approved') === 'on' || undefined } });
          onMessage({ tone: 'success', text: 'Shop bill recorded. The difference will be on the customer\'s next shipping quotation for these items.' });
          onDone();
        } catch (err) {
          onMessage({ tone: 'error', text: errorText(err) });
        }
      }}>
        <Input name="actual" type="number" step="0.01" min={0} required label="Total of the shop bills, incl. GST (₹)" defaultValue={a ? String(a.actualProductInr / 100) : ''} disabled={!!a?.appliedQuotationId} hint={r.quotedProductInr !== undefined ? `Quoted product price: ${inr(r.quotedProductInr)}` : 'No approved quotation yet'} />
        <Checkbox name="approved" label="Customer approved a bill above the allowed difference" disabled={!!a?.appliedQuotationId} />
        <Button type="submit" variant="secondary" disabled={!!a?.appliedQuotationId || r.quotedProductInr === undefined}>Record shop bill</Button>
      </form>
      {a && (
        <p className="mt-3 text-sm" data-testid="price-difference">
          Shop bill {inr(a.actualProductInr)} − quoted {inr(a.quotedProductInr)} = <strong>{a.differenceInr >= 0 ? '+' : '−'}{inr(Math.abs(a.differenceInr))}</strong>
          {a.differenceInr === 0 ? ' (no difference)' : a.appliedQuotationId ? ' · on an approved shipping quotation' : a.differenceInr > 0 ? ' · to be added to the final bill' : ' · to be deducted from the final bill'}
        </p>
      )}
    </Card>
  );
}

/** Staff correct what the customer wrote for an item (the old text stays in the audit trail below). */
function EditNotes({ notes, onSave }: { notes?: string; onSave: (notes: string) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!editing) return <Button variant="ghost" onClick={() => setEditing(true)}>{notes ? 'Edit notes' : 'Add notes'}</Button>;
  return (
    <form className="mt-3 space-y-2" onSubmit={async (e) => { e.preventDefault(); setBusy(true); try { await onSave(String(new FormData(e.currentTarget).get('notes') ?? '')); setEditing(false); } finally { setBusy(false); } }}>
      <Textarea name="notes" label="Notes" defaultValue={notes} rows={6} maxLength={1000} optional />
      <div className="flex gap-2">
        <Button type="submit" variant="secondary" loading={busy}>Save notes</Button>
        <Button type="button" variant="ghost" onClick={() => setEditing(false)} disabled={busy}>Cancel</Button>
      </div>
    </form>
  );
}

/** One row per supplier a line was bought from; the amount is the total paid to that supplier for the line. */
function PurchaseEntries({ item, onSave }: { item: Detail['items'][number]; onSave: (entries: { supplier: string; supplierOrderRef?: string; amount: { amount: number; currency: 'INR' } }[]) => Promise<void> }) {
  const existing = purchaseEntriesOf(item);
  const [rows, setRows] = useState(existing.length ? existing.map((e) => ({ supplier: e.supplier, ref: e.supplierOrderRef ?? '', rupees: String(e.amount.amount / 100) })) : [{ supplier: '', ref: '', rupees: '' }]);
  const [busy, setBusy] = useState(false);
  const set = (n: number, patch: Partial<(typeof rows)[number]>) => setRows((all) => all.map((row, k) => (k === n ? { ...row, ...patch } : row)));
  const total = rows.reduce((sum, row) => sum + (Number(row.rupees) || 0), 0);
  return (
    <form className="mt-4 space-y-2" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true);
      try { await onSave(rows.map((row) => ({ supplier: row.supplier.trim(), supplierOrderRef: row.ref.trim() || undefined, amount: { amount: Math.round(Number(row.rupees) * 100), currency: 'INR' as const } }))); } finally { setBusy(false); }
    }}>
      <p className="text-sm font-semibold">Purchases (one row per supplier)</p>
      {rows.map((row, n) => (
        <div key={n} className="grid gap-2 md:grid-cols-4 md:items-end">
          <Input label="Supplier" required value={row.supplier} onChange={(e) => set(n, { supplier: e.target.value })} />
          <Input label="Supplier order ref" optional value={row.ref} onChange={(e) => set(n, { ref: e.target.value })} />
          <Input label="Total paid (₹)" type="number" step="0.01" min={0} required value={row.rupees} onChange={(e) => set(n, { rupees: e.target.value })} />
          {rows.length > 1 && <Button type="button" variant="ghost" onClick={() => setRows((all) => all.filter((_, k) => k !== n))}>Remove</Button>}
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        {rows.length < 10 && <Button type="button" variant="ghost" onClick={() => setRows((all) => [...all, { supplier: '', ref: '', rupees: '' }])}>Add another supplier</Button>}
        <Button type="submit" variant="secondary" loading={busy}>{existing.length ? 'Update purchases' : 'Record purchases'}</Button>
        {rows.length > 1 && <span className="text-sm">Total {inr(Math.round(total * 100))}</span>}
      </div>
    </form>
  );
}

function RequestAdmin() {
  const params = useSearchParams();
  const id = params.get('id');
  const { can, userId } = useAdmin();
  const { data: r, error, loading, reload } = useAdminApi<Detail>(id ? `/admin/shopping-requests/${id}` : null);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string } | undefined>(
    params.get('created') ? { tone: 'success', text: `Request registered on the customer's behalf.${params.get('notified') ? ' The customer was notified.' : ' The customer was not notified.'}` } : undefined,
  );
  if (loading) return <Loading />;
  if (error || !r) return <ErrorState error={error} onRetry={reload} />;
  const next = SHOPPING_REQUEST_TRANSITIONS[r.status];
  const canQuote = can('quotations:write') && ['REVIEWING', 'PRICE_VERIFICATION', 'CUSTOMER_APPROVAL_REQUIRED'].includes(r.status);

  async function update(body: Record<string, unknown>) {
    try {
      await adminApi(`/admin/shopping-requests/${r!.id}`, { method: 'PATCH', body: { expectedVersion: r!.version, ...body } });
      setMsg({ tone: 'success', text: 'Updated.' });
      void reload();
    } catch (err) {
      setMsg({ tone: 'error', text: errorText(err) });
    }
  }

  const suggested = r.items.reduce((s, i) => s + (i.maxBudget?.currency === 'INR' ? i.maxBudget.amount : 0), 0);
  return (
    <>
      <PageHeader title={`Request ${r.requestNumber}`} intro={r.customer ? `${r.customer.fullName} · ${r.customer.email} · ${countryLabel(r.customer.country)}` : undefined} actions={<StatusBadge entity="shopping" status={r.status} />} />
      {msg && <div className="mb-4"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
      <div className="mb-6"><JobCosting jobType="SHOPPING_REQUEST" jobId={r.id} /></div>
      <div className="grid gap-6 xl:grid-cols-[1fr_360px]">
        <div className="space-y-4">
          {r.requestSource && r.requestSource !== 'customer_portal' && (
            <Card>
              <h2 className="mb-3 font-bold">Created on behalf of the customer</h2>
              <DefinitionList rows={[
                ['Created via', r.requestSource === 'customer_support' ? 'Customer support' : 'Admin'],
                ['Created by', r.createdByStaff?.email ?? r.createdByStaff?.id],
                ['Created for', r.customer ? `${r.customer.fullName} (${r.customer.email})` : r.userId],
                ['Created at', date(r.createdAt, true)],
              ]} />
            </Card>
          )}
          {r.customerNotes && <Alert title="Customer notes">{r.customerNotes}</Alert>}
          {r.items.map((i, idx) => (
            <Card key={i.id}>
              <h2 className="font-bold">{idx + 1}. {i.productName}</h2>
              <div className="mt-3">
                <DefinitionList rows={[
                  ['Link', i.productUrl ? <a className="break-all underline" href={i.productUrl} target="_blank" rel="noopener noreferrer nofollow">{i.productUrl}</a> : undefined],
                  ['Store', i.preferredStore], ['Qty', i.quantity], ['Size', i.size], ['Colour', i.color], ['Brand', i.brand],
                  ['Budget', money(i.maxBudget)], ['Origin', i.originRequirement], ['Notes', i.notes],
                  ['Purchase', purchaseEntriesOf(i).length ? (
                    <ul>
                      {purchaseEntriesOf(i).map((p, n) => <li key={n}>{p.supplier} · {money(p.amount)}{p.supplierOrderRef ? ` · ${p.supplierOrderRef}` : ''}</li>)}
                      {purchaseEntriesOf(i).length > 1 && <li className="font-semibold">Total {money(purchaseTotalOf(i))}</li>}
                    </ul>
                  ) : undefined],
                ]} />
              </div>
              {can('shopping:write') && !['CANCELLED', 'COMPLETED'].includes(r.status) && <EditNotes key={`${i.id}-${r.version}`} notes={i.notes} onSave={(notes) => update({ itemNotes: [{ itemId: i.id, notes }] })} />}
              <AdminShipCheck check={i.shipCheck} base={`/admin/shopping-requests/${r.id}/items/${i.id}/ship-check`} canEdit={can('shopping:write')} onDone={() => void reload()} />
              <div className="mt-3 flex gap-2">
                {r.referenceImages.filter((x) => x.itemId === i.id).map((img) => (
                  <a key={img.url} href={img.url} target="_blank" rel="noopener noreferrer"><RawImage src={img.url} alt="" className="h-20 w-20 rounded-lg object-cover" /></a>
                ))}
              </div>
              {can('shopping:write') && ['PURCHASE_IN_PROGRESS', 'PURCHASED', 'RECEIVED'].includes(r.status) && (
                <PurchaseEntries key={`${i.id}-${r.version}`} item={i} onSave={(entries) => update({ purchaseEntries: [{ itemId: i.id, entries }] })} />
              )}
            </Card>
          ))}
          {['PURCHASE_IN_PROGRESS', 'PURCHASED', 'RECEIVED', 'COMPLETED'].includes(r.status) && can('shopping:write') && <PurchaseCard r={r} onDone={() => void reload()} onMessage={setMsg} />}
          {canQuote && (
            <QuotationBuilder subjectType="SHOPPING_REQUEST" subjectId={r.id} defaultCurrency={r.customer?.preferredCurrency ?? 'INR'} suggestedProductInr={suggested || undefined} onDone={() => { setMsg({ tone: 'success', text: 'Quotation saved.' }); void reload(); }} />
          )}
        </div>
        <div className="space-y-4">
          {can('shopping:write') && (
            <Card>
              <h2 className="mb-3 font-bold">Workflow</h2>
              <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); void update({ status: f.get('status'), cancelledReason: f.get('reason') || undefined }); }}>
                <Select name="status" label="Move to" defaultValue={next[0]}>
                  {SHOPPING_REQUEST_STATUSES.filter((s) => next.includes(s)).map((s) => <option key={s} value={s}>{t(`status.shopping.${s}`)}</option>)}
                </Select>
                <Input name="reason" label="Reason (for cancellation)" optional />
                <Button type="submit" disabled={!next.length}>Update status</Button>
              </form>
              <Button variant="ghost" className="mt-3" onClick={() => update({ assignedAgentId: userId })}>Assign to me</Button>
              {['PURCHASED', 'PURCHASE_IN_PROGRESS'].includes(r.status) && r.customer?.lockerId && (
                <LinkButton variant="secondary" className="mt-3" href={`/admin/lockers/receive/?locker=${r.customer.lockerId}`}>Receive package</LinkButton>
              )}
            </Card>
          )}
          <Card>
            <h2 className="mb-3 font-bold">Quotations</h2>
            <ul className="space-y-2 text-sm">
              {r.quotations.map((q) => (
                <li key={q.id} className="flex items-center justify-between gap-2">
                  <AdminLink href={quotationHref(q.id)}>{q.quotationNumber}</AdminLink>
                  <StatusBadge entity="quotation" status={q.status} />
                  <span className="font-semibold">{inCurrency(q.totalDisplay, q.displayCurrency)}</span>
                  {q.status === 'DRAFT' && can('quotations:write') && <Button variant="secondary" onClick={async () => { await adminApi(`/admin/quotations/${q.id}/send`, { body: {} }); void reload(); }}>Send</Button>}
                </li>
              ))}
              {r.quotations.filter((q) => q.changeRequest).map((q) => <li key={`cr-${q.id}`}><Alert tone="warning" title="Customer requested changes">{q.changeRequest}</Alert></li>)}
            </ul>
          </Card>
          {r.customer && <AdminLink href={`/admin/customers/view/?id=${r.customer.userId}`}>Customer profile →</AdminLink>}
        </div>
      </div>
      <h2 className="mb-3 mt-8 font-bold">Audit trail</h2>
      <DataTable head={['When', 'Actor', 'Action', 'Before', 'After']}>
        {r.audit.map((a) => <tr key={a.id}><Td>{date(a.timestamp, true)}</Td><Td>{a.actorEmail ?? a.actorType}</Td><Td>{a.action}</Td><Td><JsonDiff value={a.previousValue} /></Td><Td><JsonDiff value={a.newValue} /></Td></tr>)}
      </DataTable>
    </>
  );
}

export default function Page() {
  return <RequirePermission permission="shopping:read"><Suspense fallback={<Loading />}><RequestAdmin /></Suspense></RequirePermission>;
}
