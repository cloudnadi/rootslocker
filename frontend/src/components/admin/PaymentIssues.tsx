'use client';

import type { Money } from '@rootslocker/shared';
import { useState } from 'react';
import { useAdmin } from '@/components/admin/AdminShell';
import { AdminLink, adminApi, errorText, useAdminApi } from '@/components/admin/common';
import { Alert, Button, Card, Input, StatusBadge } from '@/components/ui';
import { date, money } from '@/lib/format';

interface Issue {
  issue: 'NO_PAYMENT' | 'FAILED';
  order: { id: string; orderNumber: string; amount: Money; transactionType: string; createdAt: string };
  customer: { userId: string; name?: string; email?: string };
  quotation?: { id: string; quotationNumber: string };
  latest?: { id: string; paymentId: string; status: string; failureReason?: string; createdAt: string };
  canReopen: boolean;
  reopenBlockedReason?: string;
}

/**
 * "Needs attention" on Admin → Payments: unpaid orders whose payment never started or whose last attempt failed, with
 * the two ways out: start a new payment for the customer, or reopen the quotation for them to approve again.
 */
export function PaymentIssues({ onChange }: { onChange: () => void }) {
  const { can } = useAdmin();
  const { data, reload } = useAdminApi<{ items: Issue[] }>('/admin/payment-issues');
  const [msg, setMsg] = useState<{ tone: 'success' | 'error' | 'warning'; text: string }>();
  const [busy, setBusy] = useState<string>();
  const [reopening, setReopening] = useState<string>();
  const [reason, setReason] = useState('');
  const editable = can('payments:write');
  if (!data?.items.length) return msg ? <div className="mb-6"><Alert tone={msg.tone}>{msg.text}</Alert></div> : null;

  const done = () => {
    void reload();
    onChange();
  };

  async function start(i: Issue, manual = false) {
    setBusy(i.order.id);
    setMsg(undefined);
    try {
      const p = await adminApi<{ paymentId: string; status: string; failureReason?: string }>(`/admin/orders/${i.order.id}/start-payment`, { body: { manual } });
      setMsg(p.status === 'FAILED'
        ? { tone: 'warning', text: `Payment ${p.paymentId} still could not be started: ${p.failureReason ?? 'the payment provider did not answer'}. Check the payment provider settings and try again later, or use a bank-transfer payment.` }
        : manual
          ? { tone: 'success', text: `Bank-transfer payment ${p.paymentId} is waiting below (Pending). When the money arrives, use Record → Paid. The customer has been told.` }
          : { tone: 'success', text: `Payment ${p.paymentId} is ready for the customer and they have been told. Recorded in the audit log.` });
      done();
    } catch (err) {
      setMsg({ tone: 'error', text: errorText(err) });
    } finally {
      setBusy(undefined);
    }
  }

  async function reopen(e: React.FormEvent<HTMLFormElement>, i: Issue) {
    e.preventDefault();
    setBusy(i.order.id);
    setMsg(undefined);
    try {
      await adminApi(`/admin/orders/${i.order.id}/reopen-quotation`, { body: { reason } });
      setMsg({ tone: 'success', text: `Quotation ${i.quotation?.quotationNumber} is open again and the customer has been told. Order ${i.order.orderNumber} is cancelled. Recorded in the audit log.` });
      setReopening(undefined);
      setReason('');
      done();
    } catch (err) {
      setMsg({ tone: 'error', text: errorText(err) });
    } finally {
      setBusy(undefined);
    }
  }

  return (
    <section className="mb-8" aria-labelledby="payment-issues" data-testid="payment-issues">
      <h2 id="payment-issues" className="mb-1 text-lg font-bold">Needs attention ({data.items.length})</h2>
      <p className="mb-3 text-sm text-charcoal-600">
        Unpaid orders whose payment could not be started or whose last attempt failed. <strong>Start payment</strong> gives the customer a payment to complete under Payments.{' '}
        <strong>Bank transfer</strong> creates a payment to record as paid when the money arrives (no payment gateway).{' '}
        <strong>Reopen quotation</strong> cancels the unpaid order and puts the quotation back to &ldquo;Awaiting approval&rdquo;, so the customer approves and pays again.
      </p>
      {msg && <div className="mb-3"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
      <ul className="space-y-3">
        {data.items.map((i) => (
          <li key={i.order.id}>
            <Card className="border-[#7A3522]/30">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="text-sm">
                  <p className="font-semibold">
                    Order {i.order.orderNumber} · {money(i.order.amount)}
                    {i.quotation && <span className="font-normal text-charcoal-600"> · quotation {i.quotation.quotationNumber}</span>}
                  </p>
                  <p>
                    <AdminLink href={`/admin/customers/view/?id=${i.customer.userId}`}>{i.customer.name ?? i.customer.userId}</AdminLink>
                    {i.customer.email && <span className="text-charcoal-600"> · {i.customer.email}</span>}
                  </p>
                  <p className="mt-1 text-charcoal-700">
                    {i.latest ? <>Last attempt {i.latest.paymentId}, {date(i.latest.createdAt, true)}: {i.latest.failureReason ?? 'failed'}</> : <>No payment was ever created (approved {date(i.order.createdAt, true)}).</>}
                  </p>
                  {i.reopenBlockedReason && <p className="mt-1 text-charcoal-600">Cannot reopen: {i.reopenBlockedReason}</p>}
                </div>
                {i.latest ? <StatusBadge entity="payment" status={i.latest.status} /> : <span className="rounded-full bg-[#7A3522]/10 px-2.5 py-0.5 text-xs font-semibold text-[#7A3522]">No payment</span>}
              </div>
              {editable && (
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button variant="secondary" onClick={() => void start(i)} loading={busy === i.order.id && reopening !== i.order.id} disabled={!!busy}>Start payment</Button>
                  <Button variant="ghost" onClick={() => void start(i, true)} disabled={!!busy}>Bank transfer</Button>
                  {i.canReopen && reopening !== i.order.id && <Button variant="ghost" onClick={() => { setReopening(i.order.id); setReason(''); }} disabled={!!busy}>Reopen quotation</Button>}
                </div>
              )}
              {reopening === i.order.id && (
                <form onSubmit={(e) => void reopen(e, i)} className="mt-4 grid gap-3 md:grid-cols-[1fr_auto] md:items-end">
                  <Input label="Reason (kept in the audit log)" value={reason} maxLength={500} required onChange={(e) => setReason(e.target.value)} placeholder="e.g. Payment gateway was down when the customer approved" />
                  <div className="flex gap-2">
                    <Button type="submit" loading={busy === i.order.id} disabled={!reason.trim()}>Reopen</Button>
                    <Button type="button" variant="ghost" onClick={() => setReopening(undefined)}>Cancel</Button>
                  </div>
                </form>
              )}
            </Card>
          </li>
        ))}
      </ul>
    </section>
  );
}
