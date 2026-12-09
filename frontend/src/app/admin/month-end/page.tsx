'use client';

import type { MonthCloseSnapshot } from '@rootslocker/shared';
import { useState } from 'react';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { Alert, Badge, Button, Card, DataTable, ErrorState, Loading, PageHeader, Td, Textarea, Checkbox } from '@/components/ui';
import { t } from '@/i18n';
import { date, inr } from '@/lib/format';

interface Close {
  status: 'CLOSED' | 'REOPENED'; closedAt: string; closedByEmail?: string; note?: string; snapshot: MonthCloseSnapshot;
  acknowledgedUncostedOrders?: number; reopenedAt?: string; reopenReason?: string; closeCount: number;
}
interface Month { month: string; name: string; ended: boolean; status: 'OPEN' | 'CLOSED' | 'REOPENED'; close?: Close }
interface Preview {
  month: string; name: string; snapshot: MonthCloseSnapshot;
  blockers: { pendingClaims: { count: number; amountInr: number; numbers: string[] } };
  warnings: { uncostedOrders: { count: number; incomeInr: number } };
  info: { approvedUnpaidClaims: { count: number; amountInr: number } };
}
interface Check { matches: boolean; differences: { line: string; closedInr: number; nowInr: number }[] }

const LINE_LABELS: Record<string, string> = {
  incomeInr: 'Income', orderCostsInr: 'Order costs', grossMarginInr: 'Gross margin', unlinkedCostsInr: 'Costs not linked to an order',
  overheadsInr: 'Overheads', staffClaimsInr: 'Staff claims', payrollInr: 'Payroll', totalCostsInr: 'Total costs', netResultInr: 'Net result',
};
const money = (v: number | null) => (v === null ? '—' : inr(v));
const TONE = { OPEN: 'neutral', CLOSED: 'green', REOPENED: 'accent' } as const;

function Figures({ s }: { s: MonthCloseSnapshot }) {
  return (
    <DataTable head={['', 'Amount']}>
      {(Object.keys(LINE_LABELS) as (keyof MonthCloseSnapshot)[]).map((k) => (
        <tr key={k} className={k === 'grossMarginInr' || k === 'netResultInr' ? 'font-bold' : undefined}><Td>{LINE_LABELS[k]}</Td><Td>{money(s[k])}</Td></tr>
      ))}
    </DataTable>
  );
}

function Drift({ month }: { month: string }) {
  const { data } = useAdminApi<Check>(`/admin/books/months/${month}/check`);
  if (!data) return null;
  if (data.matches) return <Alert tone="success">Today&apos;s figures for this month still match what was closed.</Alert>;
  return (
    <Alert tone="warning" title="Figures have changed since the close">
      Payments and orders can still change after a close, so income can drift even though costs are locked.
      <ul className="mt-1 list-disc pl-5">
        {data.differences.map((d) => <li key={d.line}>{LINE_LABELS[d.line] ?? d.line}: {inr(d.closedInr)} when closed, {inr(d.nowInr)} now</li>)}
      </ul>
    </Alert>
  );
}

function ClosePanel({ month, onDone }: { month: Month; onDone: () => void }) {
  const preview = useAdminApi<Preview>(`/admin/books/months/${month.month}/preview`);
  const [note, setNote] = useState('');
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  if (preview.loading) return <Loading />;
  if (preview.error || !preview.data) return <ErrorState error={preview.error} onRetry={preview.reload} />;
  const p = preview.data;
  const blocked = p.blockers.pendingClaims.count > 0;
  const needsAck = p.warnings.uncostedOrders.count > 0;

  async function close() {
    setBusy(true);
    setError(undefined);
    try {
      await adminApi(`/admin/books/months/${month.month}/close`, { body: { note: note || undefined, acknowledgeUncosted: ack } });
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-charcoal-600">Closing locks every expense, overhead, claim approval and payroll entry dated in {p.name}. This is what will be recorded:</p>
      <Figures s={p.snapshot} />
      {blocked && <Alert tone="error" title="Claims still awaiting approval">{p.blockers.pendingClaims.count} claim{p.blockers.pendingClaims.count === 1 ? '' : 's'} ({inr(p.blockers.pendingClaims.amountInr)}) for this month: {p.blockers.pendingClaims.numbers.join(', ')}. Approve or reject {p.blockers.pendingClaims.count === 1 ? 'it' : 'them'} first, because approving after the close would change the month.</Alert>}
      {needsAck && <Alert tone="warning" title="Some paid orders have no costs">{p.warnings.uncostedOrders.count} paid order{p.warnings.uncostedOrders.count === 1 ? '' : 's'} ({inr(p.warnings.uncostedOrders.incomeInr)} of income) have no costs recorded, so the margin is overstated. Enter their costs before closing, or close knowingly.</Alert>}
      {p.info.approvedUnpaidClaims.count > 0 && <p className="text-xs text-charcoal-600">{p.info.approvedUnpaidClaims.count} approved claim{p.info.approvedUnpaidClaims.count === 1 ? ' is' : 's are'} not paid yet ({inr(p.info.approvedUnpaidClaims.amountInr)}). Paying them later does not change the figures, so it is still allowed.</p>}
      {needsAck && <Checkbox label="I understand the margin is overstated and want to close anyway" checked={ack} onChange={(e) => setAck(e.target.checked)} />}
      <Textarea label="Note" optional hint="For example: reported to the CA on 5 December." value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
      {error && <Alert tone="error">{error}</Alert>}
      <Button onClick={close} loading={busy} disabled={blocked || (needsAck && !ack)}>Close {p.name}</Button>
    </div>
  );
}

function ReopenPanel({ month, onDone }: { month: Month; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function reopen() {
    setBusy(true);
    setError(undefined);
    try {
      await adminApi(`/admin/books/months/${month.month}/reopen`, { body: { reason } });
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-3">
      <Alert tone="warning">Reopening unlocks {month.name} for corrections and is recorded in the audit log with your reason. Close it again when you are done, and tell your CA if the figures they hold have changed.</Alert>
      <Textarea label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
      {error && <Alert tone="error">{error}</Alert>}
      <Button variant="danger" onClick={reopen} loading={busy} disabled={reason.trim().length < 3}>Reopen {month.name}</Button>
    </div>
  );
}

export default function MonthEnd() {
  const { can } = useAdmin();
  const { data, error, loading, reload } = useAdminApi<{ currentMonth: string; items: Month[] }>('/admin/books/months');
  const [open, setOpen] = useState<string>();
  const selected = data?.items.find((m) => m.month === open);

  return (
    <RequirePermission permission="reports:finance">
      <PageHeader title={t('admin.nav.monthEnd')} intro="Close a month once its books are reported. Entries dated in a closed month can no longer be added, removed or changed, so the figures your accountant holds stay put." />
      {loading ? <Loading /> : error || !data ? <ErrorState error={error} onRetry={reload} /> : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
          <DataTable head={['Month', 'Status', 'Closed', '']}>
            {data.items.map((m) => (
              <tr key={m.month} className={m.month === open ? 'bg-sand-100' : undefined}>
                <Td>{m.name}{m.month === data.currentMonth && <span className="ml-2 text-xs text-charcoal-600">(current)</span>}</Td>
                <Td><Badge tone={TONE[m.status]}>{m.status === 'OPEN' ? 'Open' : m.status === 'CLOSED' ? 'Closed' : 'Reopened'}</Badge></Td>
                <Td>{m.close ? date(m.close.closedAt) : '—'}</Td>
                <Td><Button variant="secondary" onClick={() => setOpen(m.month)}>{m.status === 'CLOSED' ? 'View' : m.ended ? 'Review' : 'Details'}</Button></Td>
              </tr>
            ))}
          </DataTable>
          <Card>
            {!selected ? <p className="text-sm text-charcoal-600">Choose a month to see its books, close it or check it.</p> : (
              <div className="space-y-4">
                <h2 className="text-lg font-bold">{selected.name}</h2>
                {selected.status === 'CLOSED' && selected.close && (
                  <>
                    <p className="text-sm text-charcoal-600">
                      Closed {date(selected.close.closedAt)}{selected.close.closedByEmail ? ` by ${selected.close.closedByEmail}` : ''}
                      {selected.close.closeCount > 1 ? ` (closed ${selected.close.closeCount} times)` : ''}.{selected.close.note ? ` Note: ${selected.close.note}` : ''}
                    </p>
                    {!!selected.close.acknowledgedUncostedOrders && <Alert tone="warning">Closed over {selected.close.acknowledgedUncostedOrders} paid order{selected.close.acknowledgedUncostedOrders === 1 ? '' : 's'} with no costs recorded, so the margin was knowingly incomplete.</Alert>}
                    <Figures s={selected.close.snapshot} />
                    <Drift month={selected.month} />
                    {can('books:reopen') && <ReopenPanel month={selected} onDone={() => { reload(); }} />}
                  </>
                )}
                {selected.status === 'REOPENED' && selected.close && (
                  <Alert tone="warning" title="Reopened for corrections">Reopened {selected.close.reopenedAt ? date(selected.close.reopenedAt) : ''}: {selected.close.reopenReason}. Entries for this month can change until it is closed again.</Alert>
                )}
                {selected.status !== 'CLOSED' && (
                  !selected.ended ? <Alert tone="info">{selected.name} has not ended yet, so it cannot be closed.</Alert>
                    : can('books:close') ? <ClosePanel key={selected.month} month={selected} onDone={reload} />
                    : <Alert tone="info">Only Finance and Super Admin can close a month.</Alert>
                )}
              </div>
            )}
          </Card>
        </div>
      )}
    </RequirePermission>
  );
}
