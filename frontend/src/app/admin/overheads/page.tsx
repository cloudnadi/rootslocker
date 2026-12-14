'use client';

import { OVERHEAD_CATEGORIES, OVERHEAD_CATEGORY_LABELS, PAYMENT_MODES, PAYMENT_MODE_LABELS, type Overhead, type OverheadCategory, type PaymentMode } from '@rootslocker/shared';
import { useState } from 'react';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { ClosedMonthNotice, MonthClosedBadge, useClosedMonths } from '@/components/admin/closed-months';
import { Alert, Badge, Button, Card, DataTable, EmptyState, ErrorState, Input, Loading, PageHeader, Select, Stat, Td } from '@/components/ui';
import { t } from '@/i18n';
import { date, inr } from '@/lib/format';
import { uploadToPresignedUrl } from '@/lib/api';

type Row = Omit<Overhead, 'receipts'> & { receipts: (Overhead['receipts'][number] & { url: string })[] };
interface Listing { items: Row[]; totalInr: number; gstInr: number; byCategory: Record<OverheadCategory, number> }

const todayIst = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const paise = (v: string) => Math.round(Number(v || 0) * 100);

function AddForm({ onSaved }: { onSaved: () => void }) {
  const blank = { category: 'SUPPLIES' as OverheadCategory, amount: '', gst: '', spentOn: todayIst(), description: '', vendor: '', vendorGstin: '', billNumber: '', paymentMode: 'UPI' as PaymentMode };
  const [d, setD] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const set = (p: Partial<typeof d>) => setD((x) => ({ ...x, ...p }));
  const isClosed = useClosedMonths();
  const locked = isClosed(d.spentOn);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await adminApi('/admin/overheads', { body: { category: d.category, amountInr: paise(d.amount), gstAmountInr: paise(d.gst), spentOn: d.spentOn, description: d.description, vendor: d.vendor, vendorGstin: d.vendorGstin, billNumber: d.billNumber, paymentMode: d.paymentMode } });
      setD({ ...blank, category: d.category, paymentMode: d.paymentMode });
      onSaved();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <form onSubmit={save} className="space-y-4" data-testid="overhead-form">
        <h2 className="font-bold">Record a company overhead</h2>
        <p className="text-xs text-charcoal-600">Running costs of the business (not tied to one customer&apos;s order). Add the bill afterwards from the list.</p>
        {error && <Alert tone="error">{error}</Alert>}
        <div className="grid gap-4 md:grid-cols-4">
          <Select label="Type" value={d.category} onChange={(e) => set({ category: e.target.value as OverheadCategory })}>{OVERHEAD_CATEGORIES.map((c) => <option key={c} value={c}>{OVERHEAD_CATEGORY_LABELS[c]}</option>)}</Select>
          <Input label="Amount paid, GST included (₹)" type="number" min={0.01} step="0.01" value={d.amount} required onChange={(e) => set({ amount: e.target.value })} />
          <Input label="of which GST (₹)" type="number" min={0} step="0.01" value={d.gst} optional hint="For input tax credit." onChange={(e) => set({ gst: e.target.value })} />
          <Input label="Date spent" type="date" max={todayIst()} value={d.spentOn} required onChange={(e) => set({ spentOn: e.target.value })} />
          <Input label="Vendor" value={d.vendor} maxLength={120} required onChange={(e) => set({ vendor: e.target.value })} />
          <Input label="Vendor GSTIN" value={d.vendorGstin} maxLength={15} optional onChange={(e) => set({ vendorGstin: e.target.value.toUpperCase() })} />
          <Input label="Bill number" value={d.billNumber} maxLength={60} optional onChange={(e) => set({ billNumber: e.target.value })} />
          <Select label="Paid by" value={d.paymentMode} onChange={(e) => set({ paymentMode: e.target.value as PaymentMode })}>{PAYMENT_MODES.map((m) => <option key={m} value={m}>{PAYMENT_MODE_LABELS[m]}</option>)}</Select>
        </div>
        <Input label="What was it for?" value={d.description} maxLength={200} required onChange={(e) => set({ description: e.target.value })} />
        {locked && <ClosedMonthNotice date={d.spentOn} />}
        <Button type="submit" disabled={busy || locked}>{busy ? t('common.saving') : 'Save overhead'}</Button>
      </form>
    </Card>
  );
}

function csv(rows: Row[]) {
  const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['Date', 'Type', 'Vendor', 'Vendor GSTIN', 'Bill number', 'Description', 'Amount (INR)', 'GST (INR)', 'Paid by', 'Recorded by', 'Status', 'Void reason'];
  const lines = rows.map((o) => [o.spentOn, OVERHEAD_CATEGORY_LABELS[o.category], o.vendor, o.vendorGstin, o.billNumber, o.description, (o.amountInr / 100).toFixed(2), (o.gstAmountInr / 100).toFixed(2), PAYMENT_MODE_LABELS[o.paymentMode], o.recordedByEmail ?? o.recordedBy, o.status, o.voidReason].map(q).join(','));
  return [head.map(q).join(','), ...lines].join('\n');
}

export default function Overheads() {
  const { can, userId } = useAdmin();
  const [f, setF] = useState({ from: '', to: '', category: '', vendor: '', includeVoided: false });
  const qs = new URLSearchParams({ ...Object.fromEntries(Object.entries({ from: f.from, to: f.to, category: f.category, vendor: f.vendor }).filter(([, v]) => v)), ...(f.includeVoided ? { includeVoided: '1' } : {}) });
  const { data, error, loading, reload } = useAdminApi<Listing>(`/admin/overheads?${qs}`);
  const isClosed = useClosedMonths();
  const [msg, setMsg] = useState<string>();

  async function attach(o: Row, files: FileList | null) {
    setMsg(undefined);
    try {
      for (const file of Array.from(files ?? [])) {
        const up = await adminApi<{ receiptId: string; key: string; url: string; method: 'PUT'; headers: Record<string, string> }>(`/admin/overheads/${o.id}/receipts/presign`, { body: { contentType: file.type, contentLength: file.size } });
        await uploadToPresignedUrl(up, file);
        await adminApi(`/admin/overheads/${o.id}/receipts`, { body: { receiptId: up.receiptId, key: up.key } });
      }
      reload();
    } catch (err) {
      setMsg(errorText(err));
    }
  }

  async function voidIt(o: Row) {
    const reason = window.prompt(`Void this overhead (${inr(o.amountInr)}, ${o.vendor})? It stays on record but stops counting. Reason:`);
    if (!reason?.trim()) return;
    setMsg(undefined);
    try {
      await adminApi(`/admin/overheads/${o.id}/void`, { body: { reason } });
      reload();
    } catch (err) {
      setMsg(errorText(err));
    }
  }

  function download() {
    if (!data) return;
    const url = URL.createObjectURL(new Blob([csv(data.items)], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `overheads-${f.from || 'all'}-${f.to || 'now'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <RequirePermission permission={['overheads:write', 'overheads:view']}>
      <PageHeader title={t('admin.nav.overheads')} intro={!can('overheads:write') ? 'A read-only view of every company overhead, with its bills.' : can('overheads:view') ? 'Everything the business spends that is not tied to one customer order. Totals also appear on the dashboard.' : 'Record running costs such as packing materials. You see your own entries; totals appear on the dashboard.'} />
      <div className="space-y-6">
        {can('overheads:write') && <AddForm onSaved={reload} />}
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => e.preventDefault()}>
          <Input type="date" label={t('admin.from')} value={f.from} onChange={(e) => setF((x) => ({ ...x, from: e.target.value }))} />
          <Input type="date" label={t('admin.to')} value={f.to} onChange={(e) => setF((x) => ({ ...x, to: e.target.value }))} />
          <Select label="Type" value={f.category} onChange={(e) => setF((x) => ({ ...x, category: e.target.value }))}><option value="">{t('common.all')}</option>{OVERHEAD_CATEGORIES.map((c) => <option key={c} value={c}>{OVERHEAD_CATEGORY_LABELS[c]}</option>)}</Select>
          <Input label="Vendor" value={f.vendor} optional onChange={(e) => setF((x) => ({ ...x, vendor: e.target.value }))} />
          <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={f.includeVoided} onChange={(e) => setF((x) => ({ ...x, includeVoided: e.target.checked }))} /> Show voided</label>
          <Button type="button" variant="secondary" onClick={download} disabled={!data?.items.length}>Download CSV</Button>
        </form>
        {msg && <Alert tone="error">{msg}</Alert>}
        {loading ? <Loading /> : error || !data ? <ErrorState error={error} onRetry={reload} /> : (
          <>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              <Card className="p-4 sm:p-4"><Stat label="Total" value={inr(data.totalInr)} sub={`GST paid ${inr(data.gstInr)}`} /></Card>
              {OVERHEAD_CATEGORIES.filter((c) => data.byCategory[c]).map((c) => <Card key={c} className="p-4 sm:p-4"><Stat label={OVERHEAD_CATEGORY_LABELS[c]} value={inr(data.byCategory[c])} /></Card>)}
            </div>
            {!data.items.length ? <EmptyState title={t('common.none')} /> : (
              <DataTable head={['Date', 'Type', 'Vendor / bill', 'For', 'Amount', 'GST', 'Paid by', 'Bills', '']}>
                {data.items.map((o) => (
                  <tr key={o.id} className={o.status === 'VOIDED' ? 'opacity-60' : undefined}>
                    <Td>{date(o.spentOn)}</Td>
                    <Td>{OVERHEAD_CATEGORY_LABELS[o.category]}</Td>
                    <Td>{o.vendor}<p className="text-xs text-charcoal-600">{[o.billNumber, o.vendorGstin].filter(Boolean).join(' · ')}</p></Td>
                    <Td>{o.description}{o.status === 'VOIDED' && <p className="text-xs"><Badge tone="red">Voided</Badge> {o.voidReason}</p>}</Td>
                    <Td>{inr(o.amountInr)}</Td>
                    <Td>{inr(o.gstAmountInr)}</Td>
                    <Td>{PAYMENT_MODE_LABELS[o.paymentMode]}<p className="text-xs text-charcoal-600">{o.recordedByEmail ?? o.recordedBy}</p></Td>
                    <Td>
                      {o.receipts.map((r, i) => <a key={r.id} className="mr-2 text-sm underline" href={r.url} target="_blank" rel="noopener noreferrer">Bill {i + 1}</a>)}
                      {o.status === 'ACTIVE' && can('overheads:write') && (o.recordedBy === userId || can('overheads:manage')) && <input type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" aria-label={`Add bill for ${o.vendor}`} className="block max-w-[10rem] text-xs" onChange={(e) => void attach(o, e.currentTarget.files)} />}
                    </Td>
                    <Td>{o.status === 'ACTIVE' && isClosed(o.spentOn) ? <MonthClosedBadge /> : o.status === 'ACTIVE' && can('overheads:write') && (o.recordedBy === userId || can('overheads:manage')) && <button className="text-sm font-semibold underline" onClick={() => voidIt(o)}>Void</button>}</Td>
                  </tr>
                ))}
              </DataTable>
            )}
          </>
        )}
      </div>
    </RequirePermission>
  );
}
