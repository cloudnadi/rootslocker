'use client';

import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS, EXPENSE_JOB_LABELS, EXPENSE_JOB_TYPES, type Expense, type ExpenseCategory, type ExpenseJobType } from '@rootslocker/shared';
import { useState } from 'react';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { ClosedMonthNotice, MonthClosedBadge, useClosedMonths } from '@/components/admin/closed-months';
import { Alert, Button, Card, DataTable, EmptyState, ErrorState, Input, Loading, PageHeader, Select, Stat, Td } from '@/components/ui';
import { t } from '@/i18n';
import { date, inr } from '@/lib/format';

interface Listing { items: Expense[]; totalInr: number; generalInr: number; orderCostsInr: number; summary: Record<ExpenseCategory, number> }

const todayIst = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);

function AddForm({ onSaved }: { onSaved: () => void }) {
  const blank = { category: EXPENSE_CATEGORIES[0] as ExpenseCategory, amount: '', spentOn: todayIst(), description: '', reference: '', forOrder: false, jobType: 'SHOPPING_REQUEST' as ExpenseJobType, jobNumber: '' };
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
      await adminApi('/admin/expenses', { body: { category: d.category, amountInr: Math.round(Number(d.amount) * 100), spentOn: d.spentOn, description: d.description, reference: d.reference, ...(d.forOrder ? { jobType: d.jobType, jobNumber: d.jobNumber } : {}) } });
      setD({ ...blank, category: d.category, forOrder: d.forOrder });
      onSaved();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <form onSubmit={save} className="space-y-4" data-testid="expense-form">
        <h2 className="font-bold">Record an expense</h2>
        {error && <Alert tone="error">{error}</Alert>}
        <div className="grid gap-4 md:grid-cols-4">
          <Select label="Type" value={d.category} onChange={(e) => set({ category: e.target.value as ExpenseCategory })}>
            {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{EXPENSE_CATEGORY_LABELS[c]}</option>)}
          </Select>
          <Input label="Amount (₹)" type="number" min={0.01} step="0.01" value={d.amount} required onChange={(e) => set({ amount: e.target.value })} />
          <Input label="Date spent" type="date" max={todayIst()} value={d.spentOn} required onChange={(e) => set({ spentOn: e.target.value })} />
          <Input label="Reference" value={d.reference} maxLength={80} optional hint="Request, shipment or tracking number." onChange={(e) => set({ reference: e.target.value })} />
        </div>
        <div className="grid gap-4 md:grid-cols-3">
          <Select label="Belongs to" value={d.forOrder ? 'ORDER' : 'GENERAL'} onChange={(e) => set({ forOrder: e.target.value === 'ORDER', jobNumber: '' })}>
            <option value="GENERAL">Not linked to an order</option>
            <option value="ORDER">A customer&apos;s order</option>
          </Select>
          {d.forOrder && (
            <>
              <Select label="Order type" value={d.jobType} onChange={(e) => set({ jobType: e.target.value as ExpenseJobType })}>
                {EXPENSE_JOB_TYPES.map((j) => <option key={j} value={j}>{EXPENSE_JOB_LABELS[j]}</option>)}
              </Select>
              <Input label="Order number" value={d.jobNumber} required placeholder={d.jobType === 'SHIPMENT' ? 'SH-XXXXXX' : d.jobType === 'GIFT_ORDER' ? 'GIFT-XXXXXX' : 'SR-XXXXXX'} onChange={(e) => set({ jobNumber: e.target.value.toUpperCase() })} />
            </>
          )}
        </div>
        <Input label="What was it for?" value={d.description} maxLength={200} required onChange={(e) => set({ description: e.target.value })} />
        {locked && <ClosedMonthNotice date={d.spentOn} />}
        <Button type="submit" disabled={busy || locked}>{busy ? t('common.saving') : 'Save expense'}</Button>
      </form>
    </Card>
  );
}

export default function AdminExpenses() {
  const { can, userId } = useAdmin();
  const [range, setRange] = useState({ from: '', to: '', category: '', scope: '' });
  const qs = new URLSearchParams(Object.fromEntries(Object.entries(range).filter(([, v]) => v)));
  const { data, error, loading, reload } = useAdminApi<Listing>(`/admin/expenses?${qs}`);
  const [removeError, setRemoveError] = useState<string>();
  const isClosed = useClosedMonths();

  async function remove(e: Expense) {
    if (!window.confirm(`Remove this expense (${inr(e.amountInr)}, ${e.description})?`)) return;
    setRemoveError(undefined);
    try {
      await adminApi(`/admin/expenses/${e.id}`, { method: 'DELETE' });
      reload();
    } catch (err) {
      setRemoveError(errorText(err));
    }
  }

  return (
    <RequirePermission permission={['expenses:write', 'expenses:view']}>
      <PageHeader title={t('admin.nav.expenses')} intro={!can('expenses:write') ? 'A read-only view of every order cost recorded by staff.' : can('expenses:view') ? 'Everything staff have spent on the business. Totals also appear on the dashboard.' : 'Record what you spend on the business. You see your own entries; totals appear on the dashboard.'} />
      <div className="space-y-6">
        {can('expenses:write') && <AddForm onSaved={reload} />}
        <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => e.preventDefault()}>
          <Input type="date" label={t('admin.from')} value={range.from} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} />
          <Input type="date" label={t('admin.to')} value={range.to} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} />
          <Select label="Type" value={range.category} onChange={(e) => setRange((r) => ({ ...r, category: e.target.value }))}>
            <option value="">{t('common.all')}</option>
            {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{EXPENSE_CATEGORY_LABELS[c]}</option>)}
          </Select>
          <Select label="Belongs to" value={range.scope} onChange={(e) => setRange((r) => ({ ...r, scope: e.target.value }))}>
            <option value="">{t('common.all')}</option>
            <option value="GENERAL">Not linked to an order</option>
            <option value="ORDER">Customer orders</option>
          </Select>
        </form>
        {removeError && <Alert tone="error">{removeError}</Alert>}
        {loading ? <Loading /> : error || !data ? <ErrorState error={error} onRetry={reload} /> : (
          <>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-5">
              <Card className="p-4 sm:p-4"><Stat label="Total" value={inr(data.totalInr)} sub={`Unlinked ${inr(data.generalInr)} · Orders ${inr(data.orderCostsInr)}`} /></Card>
              {EXPENSE_CATEGORIES.map((c) => <Card key={c} className="p-4 sm:p-4"><Stat label={EXPENSE_CATEGORY_LABELS[c]} value={inr(data.summary[c])} /></Card>)}
            </div>
            {!data.items.length ? <EmptyState title={t('common.none')} /> : (
              <DataTable head={['Date', 'Type', 'Amount', 'For', 'Order / customer', 'Reference', 'Recorded by', '']}>
                {data.items.map((e) => (
                  <tr key={e.id}>
                    <Td>{date(e.spentOn)}</Td>
                    <Td>{EXPENSE_CATEGORY_LABELS[e.category]}</Td>
                    <Td>{inr(e.amountInr)}</Td>
                    <Td>{e.description}</Td>
                    <Td>{e.jobId ? <>{e.jobNumber}<p className="text-xs text-charcoal-600">{e.customerName} · {e.customerLockerId}</p></> : 'General'}</Td>
                    <Td>{e.reference ?? '—'}</Td>
                    <Td>{e.recordedByEmail ?? e.recordedBy}</Td>
                    <Td>{isClosed(e.spentOn) ? <MonthClosedBadge /> : can('expenses:write') && (e.recordedBy === userId || can('expenses:manage')) && <button className="text-sm font-semibold underline" onClick={() => remove(e)}>Remove</button>}</Td>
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
