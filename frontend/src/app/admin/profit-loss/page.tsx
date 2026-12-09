'use client';

import { useState } from 'react';
import { RequirePermission } from '@/components/admin/AdminShell';
import { useAdminApi } from '@/components/admin/common';
import { Alert, Button, Card, DataTable, ErrorState, Input, Loading, PageHeader, Stat, Td } from '@/components/ui';
import { t } from '@/i18n';
import { inr } from '@/lib/format';

interface Figures {
  incomeInr: number; orderCostsInr: number; grossMarginInr: number; unlinkedCostsInr: number; overheadsInr: number;
  staffClaimsInr: number; overheadGstInr: number;
  /** null when your role may not see payroll: total costs and the net result then cannot be given. */
  payrollInr: number | null; totalCostsInr: number | null; netResultInr: number | null;
}
interface Report { range: { from: string; to: string }; total: Figures; uncosted: { orders: number; incomeInr: number }; months?: (Figures & { month: string })[] }

const LINES: [keyof Figures, string, 'plus' | 'minus' | 'sum'][] = [
  ['incomeInr', 'Income (paid orders)', 'plus'],
  ['orderCostsInr', 'Order costs (goods bought, courier, packing, gateway fees)', 'minus'],
  ['grossMarginInr', 'Gross margin', 'sum'],
  ['unlinkedCostsInr', 'Costs not linked to an order', 'minus'],
  ['overheadsInr', 'Company overheads', 'minus'],
  ['staffClaimsInr', 'Staff claims (approved and paid)', 'minus'],
  ['payrollInr', 'Payroll (salaries, bonuses, allowances, employer contributions)', 'minus'],
  ['netResultInr', 'Net result', 'sum'],
];

/** A figure, or a dash where the viewer's role may not see it (payroll, and so the totals that include it). */
const money = (v: number | null) => (v === null ? '—' : inr(v));
const firstOfYear = () => `${new Date().getFullYear()}-01-01`;
const today = () => new Date().toISOString().slice(0, 10);

function csv(r: Report) {
  const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const cols = [{ label: 'Total', f: r.total }, ...(r.months ?? []).map((m) => ({ label: m.month, f: m }))];
  const rows = [['Line', ...cols.map((c) => c.label)], ...LINES.map(([k, label]) => [label, ...cols.map((c) => (c.f[k] === null ? 'not available' : (c.f[k]! / 100).toFixed(2)))]), ['GST paid on overheads (included above)', ...cols.map((c) => (c.f.overheadGstInr / 100).toFixed(2))]];
  return rows.map((row) => row.map(q).join(',')).join('\n');
}

export default function ProfitLoss() {
  const [range, setRange] = useState({ from: firstOfYear(), to: today() });
  const [applied, setApplied] = useState(range);
  const { data, error, loading, reload } = useAdminApi<Report>(`/admin/reports/profit-loss?from=${applied.from}&to=${applied.to}&byMonth=1`);

  function download() {
    if (!data) return;
    const url = URL.createObjectURL(new Blob([csv(data)], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `profit-and-loss-${applied.from}-to-${applied.to}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <RequirePermission permission="reports:finance">
      <PageHeader title={t('admin.nav.profitLoss')} intro="Income against every cost recorded in RootsLocker, in total and month by month. For Super Admin and Finance." />
      <form className="mb-6 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); setApplied(range); }}>
        <Input type="date" label={t('admin.from')} value={range.from} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} />
        <Input type="date" label={t('admin.to')} value={range.to} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} />
        <Button type="submit" variant="secondary">{t('admin.apply')}</Button>
        <Button type="button" variant="secondary" onClick={download} disabled={!data}>Download CSV</Button>
      </form>
      <div className="mb-6"><Alert tone="info">A management view, not a statutory profit and loss. Costs count on the day they were spent and income on the day the order was created. GST collected, stock and depreciation are not separated, so give the CSV to your accountant for the books.</Alert></div>
      {loading ? <Loading /> : error || !data ? <ErrorState error={error} onRetry={reload} /> : (
        <div className="space-y-8">
          {data.uncosted.orders > 0 && <Alert tone="warning" title="The result is overstated">{data.uncosted.orders} paid {data.uncosted.orders === 1 ? 'order has' : 'orders have'} no costs recorded yet ({inr(data.uncosted.incomeInr)} of income). Enter their costs under Costing &amp; margin to see the true result.</Alert>}
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <Card className="p-4 sm:p-4"><Stat label="Income" value={inr(data.total.incomeInr)} /></Card>
            <Card className="p-4 sm:p-4"><Stat label="Total costs" value={money(data.total.totalCostsInr)} sub={data.total.payrollInr === null ? 'Payroll not shown to your role' : undefined} /></Card>
            <Card className="p-4 sm:p-4"><Stat label="Gross margin" value={inr(data.total.grossMarginInr)} /></Card>
            <Card className="p-4 sm:p-4"><Stat label="Net result" value={money(data.total.netResultInr)} sub={data.total.netResultInr === null ? undefined : data.total.netResultInr < 0 ? 'Loss' : 'Profit'} /></Card>
          </div>
          <DataTable head={['', 'Total', ...(data.months ?? []).map((m) => m.month)]}>
            {LINES.map(([k, label, kind]) => (
              <tr key={k} className={kind === 'sum' ? 'font-bold' : undefined}>
                <Td>{label}</Td>
                <Td>{money(data.total[k])}</Td>
                {(data.months ?? []).map((m) => <Td key={m.month}>{money(m[k])}</Td>)}
              </tr>
            ))}
          </DataTable>
          <p className="text-xs text-charcoal-600">GST paid on overheads in this period (already inside the overheads line): {inr(data.total.overheadGstInr)}.</p>
        </div>
      )}
    </RequirePermission>
  );
}
