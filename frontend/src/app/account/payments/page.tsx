'use client';

import { BilledMoney } from '@/components/account/BilledMoney';
import type { Payment } from '@rootslocker/shared';
import { useState } from 'react';
import { Alert, Button, Card, EmptyState, ErrorState, Loading, PageHeader, StatusBadge } from '@/components/ui';
import { t } from '@/i18n';
import { api, ApiError, useApi } from '@/lib/api';
import { downloadBase64 } from '@/lib/download';
import { usePublicConfig } from '@/lib/public-config';
import { useAuth } from '@/lib/auth/AuthProvider';
import { date, money } from '@/lib/format';
import { openRazorpayCheckout } from '@/lib/razorpay';

type Row = Payment & { order?: { id: string; orderNumber: string; transactionType: string; status: string } };

/** Opens Razorpay Checkout, then asks our backend to verify the signed result. */
type Msg = { tone: 'success' | 'error' | 'warning'; text: string };

function PayNow({ p, onDone }: { p: Row; onDone: (msg: Msg) => void }) {
  const { session } = useAuth();
  const [state, setState] = useState<'idle' | 'paying' | 'confirming'>('idle');
  const [msg, setMsg] = useState<Msg>();
  const checkout = p.nextAction?.checkout;
  if (!checkout) return null;

  async function pay() {
    setMsg(undefined);
    setState('paying');
    try {
      const result = await openRazorpayCheckout(checkout!, {
        description: `${t('payments.order')} ${p.order?.orderNumber ?? p.paymentId}`,
        email: session?.email,
        name: session?.name,
      });
      if (!result) return; // closed by the customer
      setState('confirming');
      try {
        await api(`/me/payments/${p.id}/razorpay/confirm`, { body: result });
        onDone({ tone: 'success', text: t('payments.paid') });
      } catch {
        onDone({ tone: 'warning', text: t('payments.confirmPending') });
      }
    } catch (err) {
      setMsg({ tone: 'error', text: (err as Error).message });
    } finally {
      setState('idle');
    }
  }

  return (
    <div className="mt-4 space-y-3">
      {p.failureReason && !msg && <Alert tone="warning">{t('payments.attemptFailed', { reason: p.failureReason })}</Alert>}
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="accent" onClick={pay} loading={state !== 'idle'} disabled={state !== 'idle'}>
          {state === 'paying' ? t('payments.paying') : state === 'confirming' ? t('payments.confirming') : `${t('payments.payNow')} · ${money(p.amount)}`}
        </Button>
      </div>
      <p className="text-xs text-charcoal-600">{t('payments.payNowHint')}</p>
    </div>
  );
}

/** Receipt and GST tax invoice downloads for a payment that has been paid (or refunded). */
function Documents({ p }: { p: Row }) {
  const { config } = usePublicConfig();
  const [state, setState] = useState<{ doc?: 'receipt' | 'invoice'; failed?: string }>({});
  async function download(doc: 'receipt' | 'invoice') {
    setState({ doc });
    try {
      downloadBase64(await api<{ filename: string; contentType: string; contentBase64: string }>(`/me/payments/${p.id}/${doc}`));
      setState({});
    } catch (err) {
      setState({ failed: err instanceof ApiError && err.code === 'GST_NOT_CONFIGURED' ? t('payments.invoicePending') : t(doc === 'receipt' ? 'payments.receiptFailed' : 'payments.invoiceFailed') });
    }
  }
  return (
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <Button variant="secondary" onClick={() => void download('invoice')} loading={state.doc === 'invoice'} disabled={!!state.doc || !config.invoicesEnabled} data-testid={`invoice-${p.paymentId}`}>{t('payments.downloadInvoice')}</Button>
      <Button variant="secondary" onClick={() => void download('receipt')} loading={state.doc === 'receipt'} disabled={!!state.doc} data-testid={`receipt-${p.paymentId}`}>{t('payments.downloadReceipt')}</Button>
      {!config.invoicesEnabled && <span className="text-sm text-charcoal-600">{t('payments.invoicePending')}</span>}
      {state.failed && <span role="alert" className="text-sm font-semibold text-[#7A3522]">{state.failed}</span>}
    </div>
  );
}

export default function PaymentsPage() {
  const { data, error, loading, reload } = useApi<{ items: Row[] }>('/me/payments');
  const [notice, setNotice] = useState<Msg>();
  return (
    <>
      <PageHeader title={t('payments.title')} />
      {notice && <div className="mb-4" role="status"><Alert tone={notice.tone}>{notice.text}</Alert></div>}
      {loading ? <Loading /> : error ? <ErrorState error={error} onRetry={reload} /> : !data?.items.length ? <EmptyState title={t('payments.empty')} /> : (
        <ul className="space-y-4">
          {data.items.map((p) => (
            <li key={p.id}>
              <Card>
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <p className="text-xs uppercase tracking-wider text-charcoal-600">{t('payments.paymentId')} {p.paymentId}</p>
                    <p className="mt-1 text-2xl font-bold"><BilledMoney amount={p.amount} /></p>
                    <p className="text-sm text-charcoal-600">{t('payments.order')} {p.order?.orderNumber} · {date(p.createdAt, true)}</p>
                  </div>
                  <StatusBadge entity="payment" status={p.status} />
                </div>
                {p.status === 'PENDING' && p.nextAction?.type === 'INSTRUCTIONS' && (
                  <div className="mt-4"><Alert tone="warning">{t('payments.manualInstructions')}</Alert></div>
                )}
                {p.status === 'PENDING' && p.nextAction?.type === 'CHECKOUT' && <PayNow p={p} onDone={(m) => { setNotice(m); void reload(); }} />}
                {p.status === 'PENDING' && p.nextAction?.type === 'REDIRECT' && p.nextAction.url?.startsWith('https://') && (
                  <a href={p.nextAction.url} className="mt-4 inline-block rounded-full bg-accent-400 px-5 py-2 font-semibold">{t('quotations.approvePay')}</a>
                )}
                {p.status === 'FAILED' && p.order && (
                  <div className="mt-4 flex items-center gap-3">
                    <Alert tone="error">{p.failureReason ?? t('status.payment.FAILED')}</Alert>
                    <Button variant="secondary" onClick={async () => { await api('/me/payments', { body: { orderId: p.order!.id } }); void reload(); }}>{t('payments.retry')}</Button>
                  </div>
                )}
                {(p.status === 'PAID' || p.status === 'REFUNDED' || p.status === 'PARTIALLY_REFUNDED') && <Documents p={p} />}
                {p.refundedAmount > 0 && <p className="mt-3 text-sm">{t('payments.refunded')}: {money({ amount: p.refundedAmount, currency: p.amount.currency })}</p>}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
