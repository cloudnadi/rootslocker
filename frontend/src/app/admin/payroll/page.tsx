'use client';

import { PAYROLL_KINDS, PAYROLL_KIND_LABELS, type PayrollEntry, type PayrollKind } from '@rootslocker/shared';
import { useState } from 'react';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { ClosedMonthNotice, MonthClosedBadge, useClosedMonths } from '@/components/admin/closed-months';
import { Alert, Badge, Button, Card, DataTable, EmptyState, ErrorState, Input, Loading, PageHeader, Select, Stat, Td } from '@/components/ui';
import { t } from '@/i18n';
import { date, inr } from '@/lib/format';

interface Listing { items: PayrollEntry[]; grossInr: number; deductionsInr: number; netPayInr: number; employerContributionsInr: number; costInr: number }

const todayIst = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const paise = (v: string) => Math.round(Number(v || 0) * 100);
const MODES = { BANK_TRANSFER: 'Bank transfer', UPI: 'UPI', CASH: 'Cash' } as const;

function AddForm({ onSaved }: { onSaved: () => void }) {
  const staff = useAdminApi<{ items: { id: string; name: string; email: string }[] }>('/admin/payroll/staff');
  const blank = { kind: 'SALARY' as PayrollKind, staffId: '', period: todayIst().slice(0, 7), basic: '', allowances: [] as { label: string; amount: string }[], deductions: '', employer: '', paidOn: todayIst(), mode: 'BANK_TRANSFER' as keyof typeof MODES, reference: '', note: '' };
  const [d, setD] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const set = (p: Partial<typeof d>) => setD((x) => ({ ...x, ...p }));
  const isClosed = useClosedMonths();
  const locked = isClosed(d.period);
  const gross = paise(d.basic) + d.allowances.reduce((s, a) => s + paise(a.amount), 0);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await adminApi('/admin/payroll', { body: { kind: d.kind, staffId: d.staffId, period: d.period, basicInr: paise(d.basic), allowances: d.allowances.filter((a) => a.label && a.amount).map((a) => ({ label: a.label, amountInr: paise(a.amount) })), deductionsInr: paise(d.deductions), employerContributionsInr: paise(d.employer), paidOn: d.paidOn, paymentMode: d.mode, paymentReference: d.reference, note: d.note } });
      setD({ ...blank, period: d.period, paidOn: d.paidOn, mode: d.mode });
      onSaved();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <form onSubmit={save} className="space-y-4" data-testid="payroll-form">
        <h2 className="font-bold">Record a payment</h2>
        <p className="text-xs text-charcoal-600">A record for the books, not a payroll calculator: work out PF, ESI and tax in your payroll tool or with your accountant, and enter the figures here. You cannot record your own pay.</p>
        {error && <Alert tone="error">{error}</Alert>}
        <div className="grid gap-4 md:grid-cols-4">
          <Select label="Staff member" value={d.staffId} required onChange={(e) => set({ staffId: e.target.value })}>
            <option value="">Choose…</option>
            {staff.data?.items.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.email})</option>)}
          </Select>
          <Select label="Type" value={d.kind} onChange={(e) => set({ kind: e.target.value as PayrollKind, allowances: [] })}>{PAYROLL_KINDS.map((k) => <option key={k} value={k}>{PAYROLL_KIND_LABELS[k]}</option>)}</Select>
          <Input label="For month" type="month" value={d.period} required onChange={(e) => set({ period: e.target.value })} />
          <Input label={d.kind === 'SALARY' ? 'Basic salary (₹)' : 'Amount (₹)'} type="number" min={0.01} step="0.01" value={d.basic} required onChange={(e) => set({ basic: e.target.value })} />
        </div>
        {d.kind === 'SALARY' && (
          <fieldset className="space-y-2">
            <legend className="text-sm font-semibold">Allowances paid with the salary</legend>
            {d.allowances.map((a, i) => (
              <div key={i} className="grid gap-3 md:grid-cols-[1fr_200px_auto]">
                <Input label="Allowance" value={a.label} maxLength={60} placeholder="Travel, phone, house rent…" onChange={(e) => set({ allowances: d.allowances.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
                <Input label="Amount (₹)" type="number" min={0.01} step="0.01" value={a.amount} onChange={(e) => set({ allowances: d.allowances.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)) })} />
                <button type="button" className="self-end pb-2 text-sm font-semibold underline" onClick={() => set({ allowances: d.allowances.filter((_, j) => j !== i) })}>Remove</button>
              </div>
            ))}
            {d.allowances.length < 10 && <Button type="button" variant="secondary" onClick={() => set({ allowances: [...d.allowances, { label: '', amount: '' }] })}>Add an allowance</Button>}
          </fieldset>
        )}
        <div className="grid gap-4 md:grid-cols-4">
          <Input label="Deductions (₹)" type="number" min={0} step="0.01" value={d.deductions} optional hint="Advances recovered, employee PF/ESI, tax withheld." onChange={(e) => set({ deductions: e.target.value })} />
          <Input label="Employer contributions (₹)" type="number" min={0} step="0.01" value={d.employer} optional hint="Employer PF/ESI: a cost to the business." onChange={(e) => set({ employer: e.target.value })} />
          <Input label="Paid on" type="date" max={todayIst()} value={d.paidOn} required onChange={(e) => set({ paidOn: e.target.value })} />
          <Select label="Paid by" value={d.mode} onChange={(e) => set({ mode: e.target.value as keyof typeof MODES })}>{Object.entries(MODES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <Input label="Payment reference" value={d.reference} maxLength={80} optional onChange={(e) => set({ reference: e.target.value })} />
          <Input label="Note" value={d.note} maxLength={300} optional onChange={(e) => set({ note: e.target.value })} />
        </div>
        <p className="text-sm">Gross <strong>{inr(gross)}</strong> · Net pay <strong>{inr(Math.max(0, gross - paise(d.deductions)))}</strong> · Cost to business <strong>{inr(gross + paise(d.employer))}</strong></p>
        {locked && <ClosedMonthNotice date={d.period} />}
        <Button type="submit" disabled={busy || locked}>{busy ? t('common.saving') : 'Save'}</Button>
      </form>
    </Card>
  );
}

function csv(rows: PayrollEntry[]) {
  const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['Month', 'Staff', 'Email', 'Type', 'Basic (INR)', 'Allowances (INR)', 'Gross (INR)', 'Deductions (INR)', 'Net pay (INR)', 'Employer contributions (INR)', 'Cost (INR)', 'Paid on', 'Paid by', 'Reference', 'Status', 'Void reason'];
  const f = (n: number) => (n / 100).toFixed(2);
  const lines = rows.map((e) => [e.period, e.staffName, e.staffEmail, PAYROLL_KIND_LABELS[e.kind], f(e.basicInr), f(e.grossInr - e.basicInr), f(e.grossInr), f(e.deductionsInr), f(e.netPayInr), f(e.employerContributionsInr), f(e.costInr), e.paidOn, MODES[e.paymentMode], e.paymentReference, e.status, e.voidReason].map(q).join(','));
  return [head.map(q).join(','), ...lines].join('\n');
}

export default function Payroll() {
  const { userId, can } = useAdmin();
  const [f, setF] = useState({ from: '', to: '', includeVoided: false });
  const qs = new URLSearchParams({ ...(f.from ? { from: f.from } : {}), ...(f.to ? { to: f.to } : {}), ...(f.includeVoided ? { includeVoided: '1' } : {}) });
  const { data, error, loading, reload } = useAdminApi<Listing>(`/admin/payroll?${qs}`);
  const isClosed = useClosedMonths();
  const [msg, setMsg] = useState<string>();

  async function voidIt(e: PayrollEntry) {
    const reason = window.prompt(`Void this record for ${e.staffName} (${e.period}, ${inr(e.costInr)})? It stays on record but stops counting. Reason:`);
    if (!reason?.trim()) return;
    setMsg(undefined);
    try {
      await adminApi(`/admin/payroll/${e.id}/void`, { body: { reason } });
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
    a.download = `payroll-${f.from || 'all'}-${f.to || 'now'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <RequirePermission permission="payroll:view">
      <PageHeader title={t('admin.nav.payroll')} intro={can('payroll:manage') ? 'A confidential record of salaries, bonuses and allowances paid. Visible to Super Admin and Finance only.' : 'A confidential, read-only record of salaries, bonuses and allowances paid.'} />
      <div className="space-y-6">
        {can('payroll:manage') && <AddForm onSaved={reload} />}
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => e.preventDefault()}>
          <Input type="month" label="From month" value={f.from.slice(0, 7)} onChange={(e) => setF((x) => ({ ...x, from: e.target.value }))} />
          <Input type="month" label="To month" value={f.to.slice(0, 7)} onChange={(e) => setF((x) => ({ ...x, to: e.target.value }))} />
          <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={f.includeVoided} onChange={(e) => setF((x) => ({ ...x, includeVoided: e.target.checked }))} /> Show voided</label>
          <Button type="button" variant="secondary" onClick={download} disabled={!data?.items.length}>Download CSV</Button>
        </form>
        {msg && <Alert tone="error">{msg}</Alert>}
        {loading ? <Loading /> : error || !data ? <ErrorState error={error} onRetry={reload} /> : (
          <>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
              <Card className="p-4 sm:p-4"><Stat label="Gross pay" value={inr(data.grossInr)} /></Card>
              <Card className="p-4 sm:p-4"><Stat label="Deductions" value={inr(data.deductionsInr)} /></Card>
              <Card className="p-4 sm:p-4"><Stat label="Net pay" value={inr(data.netPayInr)} /></Card>
              <Card className="p-4 sm:p-4"><Stat label="Employer contributions" value={inr(data.employerContributionsInr)} /></Card>
              <Card className="p-4 sm:p-4"><Stat label="Cost to business" value={inr(data.costInr)} /></Card>
            </div>
            {!data.items.length ? <EmptyState title={t('common.none')} /> : (
              <DataTable head={['Month', 'Staff', 'Type', 'Gross', 'Deductions', 'Net pay', 'Cost', 'Paid', '']}>
                {data.items.map((e) => (
                  <tr key={e.id} className={e.status === 'VOIDED' ? 'opacity-60' : undefined}>
                    <Td>{e.period}</Td>
                    <Td>{e.staffName}<p className="text-xs text-charcoal-600">{e.staffEmail}</p></Td>
                    <Td>{PAYROLL_KIND_LABELS[e.kind]}{e.allowances.length > 0 && <p className="text-xs text-charcoal-600">{e.allowances.map((a) => `${a.label} ${inr(a.amountInr)}`).join(', ')}</p>}{e.status === 'VOIDED' && <p className="text-xs"><Badge tone="red">Voided</Badge> {e.voidReason}</p>}</Td>
                    <Td>{inr(e.grossInr)}</Td>
                    <Td>{inr(e.deductionsInr)}</Td>
                    <Td>{inr(e.netPayInr)}</Td>
                    <Td>{inr(e.costInr)}</Td>
                    <Td>{date(e.paidOn)}<p className="text-xs text-charcoal-600">{MODES[e.paymentMode]}{e.paymentReference ? ` · ${e.paymentReference}` : ''}</p></Td>
                    <Td>{e.status === 'ACTIVE' && isClosed(e.period) ? <MonthClosedBadge /> : can('payroll:manage') && e.status === 'ACTIVE' && e.staffId !== userId && <button className="text-sm font-semibold underline" onClick={() => voidIt(e)}>Void</button>}</Td>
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
