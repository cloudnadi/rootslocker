'use client';

import { CURRENCY_DECIMALS, PAYMENT_STATUSES, type Payment } from '@rootslocker/shared';
import { useState } from 'react';
import { RequirePermission, useAdmin } from '@/components/admin/AdminShell';
import { AdminLink, StatusFilteredList, adminApi, errorText } from '@/components/admin/common';
import { Alert, Button, Card, Input, PageHeader, StatusBadge, Td } from '@/components/ui';
import { t } from '@/i18n';
import { date, money } from '@/lib/format';
import { PaymentIssues } from '@/components/admin/PaymentIssues';

export default function AdminPayments() {
  const { can } = useAdmin();
  const [active, setActive] = useState<{ p: Payment; mode: 'record' | 'refund' }>();
  const [msg, setMsg] = useState<{ tone: 'success' | 'error'; text: string }>();
  const [key, setKey] = useState(0);

  async function act(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!active) return;
    const f = new FormData(e.currentTarget);
    try {
      if (active.mode === 'record') {
        await adminApi(`/admin/payments/${active.p.id}/record`, { body: { status: f.get('status'), providerReference: f.get('ref') || undefined, failureReason: f.get('reason') || undefined } });
      } else {
        const decimals = 10 ** CURRENCY_DECIMALS[active.p.amount.currency];
        await adminApi('/admin/refunds', { body: { paymentId: active.p.id, amount: Math.round(Number(f.get('amount')) * decimals), reason: f.get('reason') } });
      }
      setMsg({ tone: 'success', text: 'Recorded and audited.' });
      setActive(undefined);
      setKey((k) => k + 1);
    } catch (err) {
      setMsg({ tone: 'error', text: errorText(err) });
    }
  }

  return (
    <RequirePermission permission="payments:read">
      <PageHeader title={t('admin.nav.payments')} intro="MVP uses the MANUAL provider: verify funds received (bank transfer / payment link) before recording a payment as Paid." />
      <PaymentIssues onChange={() => setKey((k) => k + 1)} />
      {msg && <div className="mb-4"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
      {active && (
        <Card className="mb-6 border-accent-400">
          <h2 className="mb-3 font-bold">{active.mode === 'record' ? 'Record payment' : 'Refund'} {active.p.paymentId} · {money(active.p.amount)}</h2>
          <form onSubmit={act} className="grid gap-3 md:grid-cols-4 md:items-end">
            {active.mode === 'record' ? (
              <>
                <label className="text-sm font-semibold">Result
                  <select name="status" className="mt-1 block w-full rounded-xl border border-charcoal-900/20 px-3 py-2.5"><option value="PAID">Paid</option><option value="FAILED">Failed</option><option value="AUTHORIZED">Authorised</option></select>
                </label>
                <Input name="ref" label="Provider / bank reference" optional />
                <Input name="reason" label="Failure reason" optional />
              </>
            ) : (
              <>
                <Input name="amount" type="number" step="0.01" min={0} label={`Amount (${active.p.amount.currency})`} required />
                <div className="md:col-span-2"><Input name="reason" label="Reason" required /></div>
              </>
            )}
            <div className="flex gap-2"><Button type="submit">Confirm</Button><Button type="button" variant="ghost" onClick={() => setActive(undefined)}>{t('common.cancel')}</Button></div>
          </form>
        </Card>
      )}
      <StatusFilteredList<Payment>
        key={key}
        basePath="/admin/payments"
        statuses={PAYMENT_STATUSES}
        statusEntity="payment"
        initialStatus="PENDING"
        head={['Payment', 'Customer', 'Amount', 'Provider', t('common.status'), 'Refunded', 'Created', '']}
        row={(p) => (
          <>
            <Td>{p.paymentId}</Td>
            <Td><AdminLink href={`/admin/customers/view/?id=${p.userId}`}>{p.userId.slice(0, 12)}…</AdminLink></Td>
            <Td className="font-semibold">{money(p.amount)}</Td>
            <Td>{p.provider}</Td>
            <Td><StatusBadge entity="payment" status={p.status} /></Td>
            <Td>{p.refundedAmount ? money({ amount: p.refundedAmount, currency: p.amount.currency }) : '—'}</Td>
            <Td>{date(p.createdAt, true)}</Td>
            <Td>
              {can('payments:write') && ['PENDING', 'AUTHORIZED'].includes(p.status) && <Button variant="secondary" onClick={() => setActive({ p, mode: 'record' })}>Record</Button>}
              {can('refunds:write') && ['PAID', 'PARTIALLY_REFUNDED'].includes(p.status) && <Button variant="ghost" onClick={() => setActive({ p, mode: 'refund' })}>Refund</Button>}
            </Td>
          </>
        )}
      />
    </RequirePermission>
  );
}
