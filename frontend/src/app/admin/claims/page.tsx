'use client';

import { CLAIM_CATEGORIES, CLAIM_CATEGORY_LABELS, CLAIM_STATUSES, CLAIM_STATUS_LABELS, EXPENSE_JOB_LABELS, EXPENSE_JOB_TYPES, type ClaimCategory, type ClaimStatus, type ExpenseJobType, type StaffClaim } from '@rootslocker/shared';
import { useState } from 'react';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { ClosedMonthNotice, MonthClosedBadge, useClosedMonths } from '@/components/admin/closed-months';
import { Alert, Badge, Button, Card, DataTable, EmptyState, ErrorState, Input, Loading, PageHeader, Select, Stat, Td } from '@/components/ui';
import { uploadToPresignedUrl } from '@/lib/api';
import { t } from '@/i18n';
import { date, inr } from '@/lib/format';

type Row = Omit<StaffClaim, 'receipts'> & { receipts: (StaffClaim['receipts'][number] & { url: string })[] };
interface Listing { items: Row[]; awaitingApprovalInr: number; toPayInr: number; paidInr: number }

const todayIst = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
const TONE: Record<ClaimStatus, 'neutral' | 'accent' | 'blue' | 'red' | 'green'> = { SUBMITTED: 'accent', APPROVED: 'blue', REJECTED: 'red', PAID: 'green', CANCELLED: 'neutral' };

function SubmitForm({ onSaved }: { onSaved: () => void }) {
  const blank = { category: 'TRAVEL' as ClaimCategory, amount: '', spentOn: todayIst(), description: '', distanceKm: '', forOrder: false, jobType: 'SHIPMENT' as ExpenseJobType, jobNumber: '' };
  const [d, setD] = useState(blank);
  const [files, setFiles] = useState<File[]>([]);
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
      const claim = await adminApi<{ id: string }>('/admin/claims', {
        body: { category: d.category, amountInr: Math.round(Number(d.amount) * 100), spentOn: d.spentOn, description: d.description, ...(d.distanceKm ? { distanceKm: Number(d.distanceKm) } : {}), ...(d.forOrder ? { jobType: d.jobType, jobNumber: d.jobNumber } : {}) },
      });
      try {
        for (const file of files) {
          const up = await adminApi<{ receiptId: string; key: string; url: string; method: 'PUT'; headers: Record<string, string> }>(`/admin/claims/${claim.id}/receipts/presign`, { body: { contentType: file.type, contentLength: file.size } });
          await uploadToPresignedUrl(up, file);
          await adminApi(`/admin/claims/${claim.id}/receipts`, { body: { receiptId: up.receiptId, key: up.key } });
        }
      } catch (err) {
        setError(`Your claim was submitted, but a receipt could not be attached: ${errorText(err)}`);
        onSaved();
        return;
      }
      setD({ ...blank, category: d.category });
      setFiles([]);
      onSaved();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <form onSubmit={save} className="space-y-4" data-testid="claim-form">
        <h2 className="font-bold">Submit a claim</h2>
        <p className="text-xs text-charcoal-600">Money you spent out of pocket for the business. Finance reviews it and pays you back. Attach the bill or ticket if you have one.</p>
        {error && <Alert tone="error">{error}</Alert>}
        <div className="grid gap-4 md:grid-cols-4">
          <Select label="Type" value={d.category} onChange={(e) => set({ category: e.target.value as ClaimCategory })}>{CLAIM_CATEGORIES.map((c) => <option key={c} value={c}>{CLAIM_CATEGORY_LABELS[c]}</option>)}</Select>
          <Input label="Amount (₹)" type="number" min={0.01} step="0.01" value={d.amount} required onChange={(e) => set({ amount: e.target.value })} />
          <Input label="Date spent" type="date" max={todayIst()} value={d.spentOn} required onChange={(e) => set({ spentOn: e.target.value })} />
          <Input label="Distance (km)" type="number" min={0} step="0.1" value={d.distanceKm} optional onChange={(e) => set({ distanceKm: e.target.value })} />
        </div>
        <Input label="What was it for?" value={d.description} maxLength={200} required onChange={(e) => set({ description: e.target.value })} />
        <div className="grid gap-4 md:grid-cols-3">
          <Select label="Was it for a customer's order?" value={d.forOrder ? 'YES' : 'NO'} onChange={(e) => set({ forOrder: e.target.value === 'YES', jobNumber: '' })}>
            <option value="NO">No, general business</option>
            <option value="YES">Yes, for an order</option>
          </Select>
          {d.forOrder && (
            <>
              <Select label="Order type" value={d.jobType} onChange={(e) => set({ jobType: e.target.value as ExpenseJobType })}>{EXPENSE_JOB_TYPES.map((j) => <option key={j} value={j}>{EXPENSE_JOB_LABELS[j]}</option>)}</Select>
              <Input label="Order number" value={d.jobNumber} required placeholder={d.jobType === 'SHIPMENT' ? 'SH-XXXXXX' : d.jobType === 'GIFT_ORDER' ? 'GIFT-XXXXXX' : 'SR-XXXXXX'} onChange={(e) => set({ jobNumber: e.target.value.toUpperCase() })} />
            </>
          )}
        </div>
        <label className="block text-sm font-semibold">Bill or ticket (optional)
          <input type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" className="mt-1 block text-sm font-normal" onChange={(e) => setFiles(Array.from(e.currentTarget.files ?? []))} />
        </label>
        {locked && <ClosedMonthNotice date={d.spentOn} />}
        <Button type="submit" disabled={busy || locked}>{busy ? t('common.saving') : 'Submit claim'}</Button>
      </form>
    </Card>
  );
}

export default function Claims() {
  const { can, userId } = useAdmin();
  const reviewer = can('claims:view');
  const canReview = can('claims:review');
  const [status, setStatus] = useState(reviewer ? 'SUBMITTED' : '');
  const qs = new URLSearchParams(status ? { status } : {});
  const { data, error, loading, reload } = useAdminApi<Listing>(`/admin/claims?${qs}`);
  const isClosed = useClosedMonths();
  const [msg, setMsg] = useState<string>();

  async function act(c: Row, action: 'approve' | 'reject' | 'pay' | 'cancel') {
    let body: object = {};
    if (action === 'reject') {
      const note = window.prompt(`Reject ${c.claimNumber} (${inr(c.amountInr)})? Reason for the claimant:`);
      if (!note?.trim()) return;
      body = { note };
    } else if (action === 'pay') {
      const mode = window.prompt('How was it paid? Type CASH, UPI or BANK_TRANSFER', 'BANK_TRANSFER')?.trim().toUpperCase();
      if (!mode) return;
      const reference = window.prompt('Payment reference (UTR, optional)') ?? '';
      body = { paymentMode: mode, reference };
    } else if (action === 'cancel' && !window.confirm(`Withdraw ${c.claimNumber}?`)) return;
    setMsg(undefined);
    try {
      await adminApi(`/admin/claims/${c.id}/${action}`, { body });
      reload();
    } catch (err) {
      setMsg(errorText(err));
    }
  }

  return (
    <RequirePermission permission={['claims:submit', 'claims:view']}>
      <PageHeader title={t('admin.nav.claims')} intro={!can('claims:submit') ? 'A read-only view of every staff claim and where it stands.' : reviewer ? 'Staff claims for travel, fuel and other money spent for the business. Review, approve and pay. You cannot decide your own.' : 'Money you spent for the business: submit it here and follow its progress.'} />
      <div className="space-y-6">
        {can('claims:submit') && <SubmitForm onSaved={reload} />}
        <div className="max-w-xs">
          <Select label={t('common.status')} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">{t('common.all')}</option>
            {CLAIM_STATUSES.map((s) => <option key={s} value={s}>{CLAIM_STATUS_LABELS[s]}</option>)}
          </Select>
        </div>
        {msg && <Alert tone="error">{msg}</Alert>}
        {loading ? <Loading /> : error || !data ? <ErrorState error={error} onRetry={reload} /> : (
          <>
            <div className="grid grid-cols-3 gap-4">
              <Card className="p-4 sm:p-4"><Stat label="Awaiting approval" value={inr(data.awaitingApprovalInr)} /></Card>
              <Card className="p-4 sm:p-4"><Stat label="Approved, to be paid" value={inr(data.toPayInr)} /></Card>
              <Card className="p-4 sm:p-4"><Stat label="Paid" value={inr(data.paidInr)} /></Card>
            </div>
            {!data.items.length ? <EmptyState title={t('common.none')} /> : (
              <DataTable head={['Claim', 'Date', 'Type', 'Amount', 'For', 'Claimant', 'Bills', t('common.status'), '']}>
                {data.items.map((c) => {
                  const own = c.claimantId === userId;
                  return (
                    <tr key={c.id}>
                      <Td>{c.claimNumber}</Td>
                      <Td>{date(c.spentOn)}</Td>
                      <Td>{CLAIM_CATEGORY_LABELS[c.category]}{c.distanceKm ? <p className="text-xs text-charcoal-600">{c.distanceKm} km</p> : null}</Td>
                      <Td>{inr(c.amountInr)}</Td>
                      <Td>{c.description}{c.jobNumber && <p className="text-xs text-charcoal-600">Order {c.jobNumber}{reviewer ? ` · ${c.customerName ?? ''}` : ''}</p>}</Td>
                      <Td>{c.claimantEmail ?? c.claimantId}</Td>
                      <Td>{c.receipts.map((r, i) => <a key={r.id} className="mr-2 text-sm underline" href={r.url} target="_blank" rel="noopener noreferrer">Bill {i + 1}</a>)}</Td>
                      <Td><Badge tone={TONE[c.status]}>{CLAIM_STATUS_LABELS[c.status]}</Badge>{c.decisionNote && <p className="text-xs text-charcoal-600">{c.decisionNote}</p>}{c.paymentReference && <p className="text-xs text-charcoal-600">Ref {c.paymentReference}</p>}</Td>
                      <Td>
                        <span className="flex flex-wrap gap-3 text-sm font-semibold">
                          {canReview && !own && c.status === 'SUBMITTED' && <>{isClosed(c.spentOn) ? <MonthClosedBadge /> : <button className="underline" onClick={() => act(c, 'approve')}>Approve</button>}<button className="underline" onClick={() => act(c, 'reject')}>Reject</button></>}
                          {canReview && !own && c.status === 'APPROVED' && <button className="underline" onClick={() => act(c, 'pay')}>Mark paid</button>}
                          {own && c.status === 'SUBMITTED' && <button className="underline" onClick={() => act(c, 'cancel')}>Withdraw</button>}
                        </span>
                      </Td>
                    </tr>
                  );
                })}
              </DataTable>
            )}
          </>
        )}
      </div>
    </RequirePermission>
  );
}
