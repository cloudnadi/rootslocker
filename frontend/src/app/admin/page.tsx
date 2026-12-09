'use client';

import { useState } from 'react';
import Link from 'next/link';
import { CLAIM_CATEGORIES, CLAIM_CATEGORY_LABELS, EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS, OVERHEAD_CATEGORIES, OVERHEAD_CATEGORY_LABELS } from '@rootslocker/shared';
import { Alert, Button, Card, ErrorState, Input, Loading, PageHeader, Stat } from '@/components/ui';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { useAdminApi } from '@/components/admin/common';
import { t } from '@/i18n';
import { inr } from '@/lib/format';

interface Dash {
  today: Record<string, number>;
  metrics: Record<string, number | object>;
  claims: { costInr: number; byCategory: Record<string, number>; awaitingApprovalCount: number; awaitingApprovalInr: number; toPayInr: number };
  overheads: { totalInr: number; gstInr: number; byCategory: Record<string, number> };
  expenses: { totalInr: number; generalInr: number; orderCostsInr: number; revenueInr: number; marginAfterOrderCostsInr: number; byCategory: Record<string, number> };
}

const MONEY = new Set(['offerDiscountsInr', 'creditUsedInr', 'grossSalesInr', 'personalShopperPurchasesInr', 'expensesInr', 'revenueInr', 'serviceFeesInr', 'shippingRevenueInr', 'productSalesInr']);

export default function AdminDashboard() {
  const { can } = useAdmin();
  const [range, setRange] = useState({ from: '', to: '' });
  const [applied, setApplied] = useState(range);
  const qs = new URLSearchParams({ ...(applied.from ? { from: applied.from } : {}), ...(applied.to ? { to: `${applied.to}T23:59:59Z` } : {}) });
  const { data, error, loading, reload } = useAdminApi<Dash>(`/admin/dashboard?${qs}`);
  const config = useAdminApi<{ warnings: string[] }>(can('config:read') ? '/admin/config' : null);

  return (
    <RequirePermission permission="dashboard:read">
      <PageHeader title={t('admin.title')} />
      {config.data?.warnings.map((w) => <div key={w} className="mb-3"><Alert tone="warning">{t(`admin.configWarnings.${w}`)}</Alert></div>)}
      {loading ? <Loading /> : error || !data ? <ErrorState error={error} onRetry={reload} /> : (
        <div className="space-y-8">
          <section aria-labelledby="today">
            <h2 id="today" className="mb-3 text-lg font-bold">{t('admin.today')}</h2>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
              {Object.entries(data.today).map(([k, v]) => (
                <Card key={k} className="p-4 sm:p-4"><Stat label={t(`admin.kpi.${k}`)} value={v} /></Card>
              ))}
            </div>
          </section>
          <section aria-labelledby="metrics">
            <div className="mb-3 flex flex-wrap items-end justify-between gap-4">
              <h2 id="metrics" className="text-lg font-bold">{t('admin.metrics')}</h2>
              <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); setApplied(range); }}>
                <Input type="date" label={t('admin.from')} value={range.from} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} />
                <Input type="date" label={t('admin.to')} value={range.to} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} />
                <Button type="submit" variant="secondary">{t('admin.apply')}</Button>
              </form>
            </div>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              {Object.entries(data.metrics).filter(([k]) => k !== 'range').map(([k, v]) => (
                <Card key={k} className="p-4 sm:p-4"><Stat label={t(`admin.kpi.${k}`)} value={MONEY.has(k) ? inr(v as number) : String(v)} /></Card>
              ))}
            </div>
          </section>
          <section aria-labelledby="expenses">
            <div className="mb-3 flex items-baseline justify-between gap-4">
              <h2 id="expenses" className="text-lg font-bold">Staff expenses</h2>
              {(can('expenses:write') || can('expenses:view')) && <span className="flex gap-4 text-sm font-semibold"><Link href="/admin/expenses/" className="underline">Expenses</Link>{can('expenses:view') && <Link href="/admin/costing/" className="underline">Costing &amp; margin</Link>}</span>}
            </div>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              <Card className="p-4 sm:p-4"><Stat label="Total (period above)" value={inr(data.expenses.totalInr)} sub={`Unlinked ${inr(data.expenses.generalInr)} · Orders ${inr(data.expenses.orderCostsInr)}`} /></Card>
              {EXPENSE_CATEGORIES.map((c) => <Card key={c} className="p-4 sm:p-4"><Stat label={EXPENSE_CATEGORY_LABELS[c]} value={inr(data.expenses.byCategory[c] ?? 0)} /></Card>)}
              <Card className="p-4 sm:p-4"><Stat label="Revenue after order costs" value={inr(data.expenses.marginAfterOrderCostsInr)} sub={`Revenue ${inr(data.expenses.revenueInr)} − order costs`} /></Card>
            </div>
          </section>
          <section aria-labelledby="overheads">
            <div className="mb-3 flex items-baseline justify-between gap-4">
              <h2 id="overheads" className="text-lg font-bold">Company overheads</h2>
              {(can('overheads:write') || can('overheads:view')) && <Link href="/admin/overheads/" className="text-sm font-semibold underline">Overheads</Link>}
            </div>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              <Card className="p-4 sm:p-4"><Stat label="Total (period above)" value={inr(data.overheads.totalInr)} sub={`GST paid ${inr(data.overheads.gstInr)}`} /></Card>
              {OVERHEAD_CATEGORIES.filter((c) => data.overheads.byCategory[c]).map((c) => <Card key={c} className="p-4 sm:p-4"><Stat label={OVERHEAD_CATEGORY_LABELS[c]} value={inr(data.overheads.byCategory[c] ?? 0)} /></Card>)}
            </div>
          </section>
          <section aria-labelledby="claims">
            <div className="mb-3 flex items-baseline justify-between gap-4">
              <h2 id="claims" className="text-lg font-bold">Staff claims</h2>
              {(can('claims:submit') || can('claims:view')) && <Link href="/admin/claims/" className="text-sm font-semibold underline">Staff claims</Link>}
            </div>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              <Card className="p-4 sm:p-4"><Stat label="Awaiting approval" value={String(data.claims.awaitingApprovalCount)} sub={inr(data.claims.awaitingApprovalInr)} /></Card>
              <Card className="p-4 sm:p-4"><Stat label="Approved, to be paid" value={inr(data.claims.toPayInr)} /></Card>
              <Card className="p-4 sm:p-4"><Stat label="Cost (period above)" value={inr(data.claims.costInr)} sub="Approved and paid" /></Card>
              {CLAIM_CATEGORIES.filter((c) => data.claims.byCategory[c]).map((c) => <Card key={c} className="p-4 sm:p-4"><Stat label={CLAIM_CATEGORY_LABELS[c]} value={inr(data.claims.byCategory[c] ?? 0)} /></Card>)}
            </div>
          </section>
        </div>
      )}
    </RequirePermission>
  );
}
