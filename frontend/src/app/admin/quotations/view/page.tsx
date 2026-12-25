'use client';

import { customerFacingLines, type AuditLogEntry, type DutyEstimate, type Quotation } from '@rootslocker/shared';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { AdminLink, adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { ApproveOnBehalfPanel } from '@/components/admin/ApproveOnBehalfPanel';
import { DeleteRecordPanel } from '@/components/admin/DeleteRecordPanel';
import { quotationSubjectHref } from '@/components/admin/quotation-links';
import { QuotationPdfButton } from '@/components/admin/QuotationPdfButton';
import { Alert, Button, Card, DefinitionList, ErrorState, Loading, PageHeader, StatusBadge } from '@/components/ui';
import { t } from '@/i18n';
import { date, inCurrency, inr } from '@/lib/format';

type Detail = Quotation & {
  customer?: { userId: string; fullName: string; email: string; lockerId?: string };
  payment?: { orderNumber: string; orderStatus: string; payableInr?: number; offer?: { label: string; discountInr: number }; creditInr?: number; latest?: { paymentId: string; status: string; failureReason?: string } };
  history: AuditLogEntry[];
  /** Sent to the customer at some point, so its PDF can be downloaded. */
  wasSent: boolean;
};

const HISTORY_LABELS: Record<string, string> = {
  'quotation.created': 'Created',
  'quotation.sent': 'Sent to customer',
  'quotation.cancelled': 'Cancelled',
  'quotation.approved': 'Approved by customer',
  'quotation.approved_on_behalf': 'Approved by staff for the customer',
  'quotation.changes_requested': 'Customer asked for changes',
  'quotation.reopened': 'Reopened (unpaid order cancelled)',
};

/** The reason staff gave when they approved for the customer. */
const historyNote = (a: AuditLogEntry) => (a.action === 'quotation.approved_on_behalf' ? (a.newValue as { reason?: string } | undefined)?.reason : undefined);

const local = (currency: string | undefined, n: number) => `${currency ?? ''} ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`.trim();

/** The duty estimate as staff see it: the customer's view plus confidence, source and the staff note. */
function DutyCard({ duty }: { duty: DutyEstimate }) {
  return (
    <Card>
      <h2 className="mb-3 font-bold">Duty and import tax (paid by the recipient)</h2>
      <p className="mb-2 text-sm">Status: {duty.status.replace('_', ' ').toLowerCase()} · goods value {inr(duty.goodsValueInr)}</p>
      {duty.lines.length > 0 && (
        <ul className="space-y-1 text-sm">
          {duty.lines.map((l, i) => <li key={i} className="flex justify-between gap-3"><span>{l.label}</span><span className="tabular-nums">{local(duty.currency, l.amountLocal)} (≈ {inr(l.amountInr)})</span></li>)}
          <li className="flex justify-between gap-3 border-t border-charcoal-900/10 pt-1 font-semibold"><span>Total</span><span className="tabular-nums">{local(duty.currency, duty.totalLocal)} (≈ {inr(duty.totalInr)})</span></li>
        </ul>
      )}
      {duty.reasons.length > 0 && <ul className="mt-2 list-disc pl-4 text-xs text-charcoal-700">{duty.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
      <div className="mt-3 text-xs text-charcoal-600">
        {duty.confidence && <p>Confidence: {duty.confidence}</p>}
        {duty.lastChecked && <p>Rule last checked: {date(duty.lastChecked)}</p>}
        {duty.sourceUrl && <p>Source: <a className="underline" href={duty.sourceUrl} target="_blank" rel="noopener noreferrer">{duty.sourceUrl}</a></p>}
        {duty.note && <p>Staff note: {duty.note}</p>}
      </div>
    </Card>
  );
}

function QuotationAdmin() {
  const id = useSearchParams().get('id');
  const { can } = useAdmin();
  const { data: q, error, loading, reload } = useAdminApi<Detail>(id ? `/admin/quotations/${id}` : null);
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string }>();
  if (loading) return <Loading />;
  if (error || !q) return <ErrorState error={error} onRetry={reload} />;
  const subjectHref = quotationSubjectHref(q);
  const merged = customerFacingLines(q.lines);
  const linesDiffer = merged.length !== q.lines.length;
  const terms = q.shipmentTerms;

  async function act(action: 'send' | 'cancel') {
    if (action === 'cancel' && !confirm('Cancel this quotation?')) return;
    try {
      await adminApi(`/admin/quotations/${q!.id}/${action}`, { body: {} });
      setMsg({ tone: 'success', text: action === 'send' ? 'Quotation sent to the customer.' : 'Quotation cancelled.' });
      void reload();
    } catch (err) {
      setMsg({ tone: 'error', text: errorText(err) });
    }
  }

  return (
    <>
      <PageHeader
        title={`Quotation ${q.quotationNumber}`}
        intro={t(`quotations.subject.${q.subjectType}`)}
        actions={<><span className="self-center"><StatusBadge entity="quotation" status={q.status} /></span>{q.wasSent && <QuotationPdfButton id={q.id} quotationNumber={q.quotationNumber} label="Download PDF" />}</>}
      />
      {msg && <div className="mb-6"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
      {q.status === 'CHANGES_REQUESTED' && q.changeRequest && <div className="mb-6"><Alert tone="warning" title="Customer requested changes">{q.changeRequest}</Alert></div>}
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          <Card>
            <h2 className="mb-4 font-bold">Charges</h2>
            <table className="w-full text-sm" data-testid="admin-quotation-lines">
              <tbody className="divide-y divide-charcoal-900/5">
                {q.lines.map((l, i) => (
                  <tr key={i}>
                    <th scope="row" className="py-2 text-left font-normal">{l.label}{l.estimated && <span className="ml-2 text-xs text-charcoal-500">(estimated)</span>}<span className="ml-2 text-xs text-charcoal-500">{l.code}</span></th>
                    <td className="py-2 text-right tabular-nums">{inr(l.amount)}</td>
                  </tr>
                ))}
                <tr>
                  <th scope="row" className="py-2 text-left font-semibold">Total (INR)</th>
                  <td className="py-2 text-right font-semibold tabular-nums">{inr(q.totalBase)}</td>
                </tr>
                {q.displayCurrency !== 'INR' && (
                  <tr>
                    <th scope="row" className="py-2 text-left font-normal">Customer total ({q.displayCurrency}, rate {q.exchangeRate})</th>
                    <td className="py-2 text-right tabular-nums">{inCurrency(q.totalDisplay, q.displayCurrency)}</td>
                  </tr>
                )}
              </tbody>
            </table>
            {linesDiffer && (
              <details className="mt-4 text-sm">
                <summary className="cursor-pointer text-charcoal-700">What the customer sees (some lines are combined)</summary>
                <ul className="mt-2 space-y-1">
                  {merged.map((l, i) => <li key={i} className="flex justify-between gap-3"><span>{l.label}</span><span className="tabular-nums">{inr(l.amount)}</span></li>)}
                </ul>
              </details>
            )}
            {q.notesToCustomer && <div className="mt-6"><Alert title="Notes to the customer">{q.notesToCustomer}</Alert></div>}
          </Card>
          {terms && (
            <Card>
              <h2 className="mb-3 font-bold">Shipping terms quoted</h2>
              <DefinitionList rows={[
                ['Carrier', terms.carrierCode],
                ['Service level', terms.serviceLevel],
                ['Delivery estimate', terms.estimatedDeliveryDays ? `${terms.estimatedDeliveryDays.min} to ${terms.estimatedDeliveryDays.max} days` : undefined],
                ['Package size', terms.packageDimensions ? `${terms.packageDimensions.lengthCm} × ${terms.packageDimensions.widthCm} × ${terms.packageDimensions.heightCm} cm` : undefined],
              ]} />
            </Card>
          )}
          {q.dutyEstimate && <DutyCard duty={q.dutyEstimate} />}
          <Card>
            <h2 className="mb-3 font-bold">History</h2>
            {q.history.length === 0 ? <p className="text-sm text-charcoal-600">No history recorded.</p> : (
              <ul className="space-y-2 text-sm" data-testid="admin-quotation-history">
                {q.history.map((a) => (
                  <li key={a.id} className="flex flex-wrap justify-between gap-2">
                    <span>{HISTORY_LABELS[a.action] ?? a.action}{historyNote(a) && <span className="block text-xs text-charcoal-600">{historyNote(a)}</span>}</span>
                    <span className="text-charcoal-600">{date(a.timestamp, true)} · {a.actorEmail ?? (a.actorType === 'CUSTOMER' ? 'Customer' : a.actorType === 'SYSTEM' ? 'System' : a.actorId)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
        <div className="space-y-4">
          <Card>
            <h2 className="mb-3 font-bold">Details</h2>
            <DefinitionList rows={[
              ['Customer', q.customer ? <AdminLink key="c" href={`/admin/customers/view/?id=${q.customer.userId}`}>{q.customer.fullName}</AdminLink> : q.userId],
              ['Email', q.customer?.email],
              ['Locker', q.customer?.lockerId],
              ['For', subjectHref ? <AdminLink key="s" href={subjectHref}>{t(`quotations.subject.${q.subjectType}`)}</AdminLink> : t(`quotations.subject.${q.subjectType}`)],
              ['Created', date(q.createdAt, true)],
              ['Valid until', q.validUntil ? date(q.validUntil) : undefined],
              ['Approved', q.approvedAt ? date(q.approvedAt, true) : undefined],
            ]} />
          </Card>
          {q.payment && (
            <Card>
              <h2 className="mb-3 font-bold">Payment</h2>
              <DefinitionList rows={[
                ['Order', q.payment.orderNumber],
                ['Order status', q.payment.orderStatus.replace(/_/g, ' ').toLowerCase()],
                ['Discount', q.payment.offer ? `${q.payment.offer.label} (−${inr(q.payment.offer.discountInr)})` : undefined],
                ['Credit used', q.payment.creditInr ? inr(q.payment.creditInr) : undefined],
                ['Payable', q.payment.payableInr !== undefined ? inr(q.payment.payableInr) : undefined],
                ['Latest payment', q.payment.latest ? <span key="p">{q.payment.latest.paymentId} <StatusBadge entity="payment" status={q.payment.latest.status} /></span> : 'Not started'],
                ['Failure reason', q.payment.latest?.failureReason],
              ]} />
            </Card>
          )}
          {['DRAFT', 'SENT', 'EXPIRED'].includes(q.status) && (
            <Card>
              <h2 className="mb-3 font-bold">Actions</h2>
              <div className="flex flex-col gap-2">
                {q.status === 'DRAFT' && <Button onClick={() => void act('send')}>Send to customer</Button>}
                {['DRAFT', 'SENT', 'EXPIRED'].includes(q.status) && <Button variant="ghost" onClick={() => void act('cancel')}>Cancel quotation</Button>}
                {q.status === 'EXPIRED' && <p className="text-sm text-charcoal-700">This quotation is past its valid-until date. Make a new one from the {subjectHref ? <AdminLink href={subjectHref}>{t(`quotations.subject.${q.subjectType}`).toLowerCase()}</AdminLink> : 'record'} page.</p>}
              </div>
            </Card>
          )}
          {/* An expired one too: a customer often pays in time and staff only record it later. */}
          {['SENT', 'EXPIRED'].includes(q.status) && can('quotations:approve_on_behalf') && (
            <ApproveOnBehalfPanel quotation={q} expired={q.status === 'EXPIRED'} onApproved={(text) => { setMsg({ tone: 'success', text }); void reload(); }} />
          )}
          {q.status === 'CANCELLED' && can('records:delete') && <DeleteRecordPanel kind="quotation" id={q.id} quotationNumber={q.quotationNumber} />}
        </div>
      </div>
    </>
  );
}

export default function Page() {
  return (
    <RequirePermission permission="quotations:write">
      <Suspense fallback={<Loading />}><QuotationAdmin /></Suspense>
    </RequirePermission>
  );
}
