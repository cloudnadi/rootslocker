'use client';

import { BilledMoney } from '@/components/account/BilledMoney';
import type { Payment } from '@rootslocker/shared';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Alert, Button, Card, EmptyState, ErrorState, Loading, PageHeader, StatusBadge } from '@/components/ui';
import { t } from '@/i18n';
import { api, ApiError, useApi } from '@/lib/api';
import { downloadBase64 } from '@/lib/download';
import { useAuth } from '@/lib/auth/AuthProvider';
import { date, money } from '@/lib/format';
import { openRazorpayCheckout } from '@/lib/razorpay';

type Related = { quotation?: { id: string; number: string }; shipment?: { id: string; number: string }; shoppingRequest?: { id: string; number: string } };
type InvoiceState = { status: 'ISSUED'; invoiceNumber: string } | { status: 'PENDING'; reason: 'GST_NOT_CONFIGURED' | 'RETRYING' };
type Row = Payment & { canPayOnline?: boolean; order?: { id: string; orderNumber: string; transactionType: string; status: string }; related?: Related; invoice?: InvoiceState };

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

/**
 * A payment created while online payment was not set up shows manual instructions. When online payment is available now,
 * this moves that same payment to Razorpay Checkout (same amount, same payment number); the Pay now button then appears.
 */
function PayOnlineInstead({ p, onDone }: { p: Row; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function switchOnline() {
    setBusy(true);
    setError(undefined);
    try {
      await api(`/me/payments/${p.id}/pay-online`, { body: {} });
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('common.errorGeneric'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mt-3 space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="accent" onClick={() => void switchOnline()} loading={busy} disabled={busy} data-testid={`pay-online-${p.paymentId}`}>{t('payments.payOnlineInstead')}</Button>
      </div>
      <p className="text-xs text-charcoal-600">{t('payments.payOnlineHint')}</p>
      {error && <span role="alert" className="text-sm font-semibold text-[#7A3522]">{error}</span>}
    </div>
  );
}

/** Receipt and GST tax invoice downloads for a payment that has been paid (or refunded). */
function Documents({ p }: { p: Row }) {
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
  // The invoice button is only active when the invoice exists, so it never fails. Until then it is disabled and says why and when.
  const invoice = p.invoice ?? { status: 'PENDING' as const, reason: 'RETRYING' as const };
  const pending = invoice.status === 'PENDING' ? invoice : undefined;
  const whyId = `invoice-why-${p.paymentId}`;
  return (
    <div className="mt-4 space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={() => void download('invoice')} loading={state.doc === 'invoice'} disabled={!!state.doc || !!pending} aria-describedby={pending ? whyId : undefined} data-testid={`invoice-${p.paymentId}`}>{t('payments.downloadInvoice')}</Button>
        <Button variant="secondary" onClick={() => void download('receipt')} loading={state.doc === 'receipt'} disabled={!!state.doc} data-testid={`receipt-${p.paymentId}`}>{t('payments.downloadReceipt')}</Button>
        {invoice.status === 'ISSUED' && <span className="text-sm text-charcoal-600">{t('payments.invoiceNumber')} {invoice.invoiceNumber}</span>}
      </div>
      {pending && (
        <p id={whyId} className="text-sm text-charcoal-600" data-testid={`invoice-pending-${p.paymentId}`}>
          {t(`payments.invoiceWhy.${pending.reason}`)} {t('payments.invoiceWhen')}
        </p>
      )}
      {state.failed && <span role="alert" className="text-sm font-semibold text-[#7A3522]">{state.failed}</span>}
    </div>
  );
}

/** Cancels an unpaid order that has no quotation (a Shop order): the way out of a payment the customer no longer wants to make. */
function CancelOrder({ p, onDone }: { p: Row; onDone: (m: Msg) => void }) {
  const [busy, setBusy] = useState(false);
  if (p.order?.status !== 'PENDING_PAYMENT' || !['PENDING', 'FAILED'].includes(p.status) || p.related?.quotation) return null;
  async function cancel() {
    if (!confirm(t('payments.cancelOrderConfirm'))) return;
    setBusy(true);
    try {
      await api(`/me/orders/${p.order!.id}/cancel`, { body: {} });
      onDone({ tone: 'success', text: t('payments.orderCancelled') });
    } catch (err) {
      onDone({ tone: 'error', text: err instanceof ApiError ? err.message : t('common.errorGeneric') });
    } finally {
      setBusy(false);
    }
  }
  return <div className="mt-3"><Button variant="ghost" onClick={() => void cancel()} loading={busy} disabled={busy} data-testid={`cancel-order-${p.paymentId}`}>{t('payments.cancelOrder')}</Button></div>;
}

/** The records a payment is for: quotation, and the shipment or shopping request. Each opens that record. */
function RelatedRecords({ r }: { r?: Related }) {
  if (!r || (!r.quotation && !r.shipment && !r.shoppingRequest)) return null;
  const links = [
    r.quotation && { key: 'q', label: t('payments.relatedQuotation'), number: r.quotation.number, href: `/account/quotations/view/?id=${r.quotation.id}` },
    r.shipment && { key: 's', label: t('payments.relatedShipment'), number: r.shipment.number, href: `/account/shipments/view/?id=${r.shipment.id}` },
    r.shoppingRequest && { key: 'r', label: t('payments.relatedShoppingRequest'), number: r.shoppingRequest.number, href: `/account/shopping-requests/view/?id=${r.shoppingRequest.id}` },
  ].filter((x): x is { key: string; label: string; number: string; href: string } => !!x);
  return (
    <p className="mt-2 text-sm text-charcoal-800" data-testid="payment-related">
      {t('payments.related')}:{' '}
      {links.map((l, i) => (
        <span key={l.key}>
          {i > 0 && ' · '}
          {l.label} <Link className="font-semibold underline" href={l.href}>{l.number}</Link>
        </span>
      ))}
    </p>
  );
}

export default function PaymentsPage() {
  const { data, error, loading, reload } = useApi<{ items: Row[] }>('/me/payments');
  const [notice, setNotice] = useState<Msg>();
  // A link from a quotation or shipment (…/payments/#payment-<id>) lands on that payment's card.
  useEffect(() => {
    if (!data || !window.location.hash.startsWith('#payment-')) return;
    document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ block: 'start' });
  }, [data]);
  return (
    <>
      <PageHeader title={t('payments.title')} />
      {notice && <div className="mb-4" role="status"><Alert tone={notice.tone}>{notice.text}</Alert></div>}
      {loading ? <Loading /> : error ? <ErrorState error={error} onRetry={reload} /> : !data?.items.length ? <EmptyState title={t('payments.empty')} /> : (
        <ul className="space-y-4">
          {data.items.map((p) => (
            <li key={p.id} id={`payment-${p.id}`} className="scroll-mt-24">
              <Card>
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <p className="text-xs uppercase tracking-wider text-charcoal-600">{t('payments.paymentId')} {p.paymentId}</p>
                    <p className="mt-1 text-2xl font-bold"><BilledMoney amount={p.amount} /></p>
                    <p className="text-sm text-charcoal-600">{t('payments.order')} {p.order?.orderNumber} · {date(p.createdAt, true)}</p>
                    <RelatedRecords r={p.related} />
                  </div>
                  <StatusBadge entity="payment" status={p.status} />
                </div>
                {p.status === 'PENDING' && p.nextAction?.type === 'INSTRUCTIONS' && (
                  <div className="mt-4"><Alert tone="warning">{t('payments.manualInstructions')}</Alert></div>
                )}
                {p.status === 'PENDING' && p.nextAction?.type === 'INSTRUCTIONS' && p.canPayOnline && <PayOnlineInstead p={p} onDone={() => void reload()} />}
                {p.status === 'PENDING' && p.nextAction?.type === 'CHECKOUT' && <PayNow p={p} onDone={(m) => { setNotice(m); void reload(); }} />}
                {p.status === 'PENDING' && p.nextAction?.type === 'REDIRECT' && p.nextAction.url?.startsWith('https://') && (
                  <a href={p.nextAction.url} className="mt-4 inline-block rounded-full bg-accent-400 px-5 py-2 font-semibold">{t('quotations.approvePay')}</a>
                )}
                {p.status === 'FAILED' && p.order && (
                  <div className="mt-4 flex items-center gap-3">
                    <Alert tone="error">{p.failureReason ?? t('status.payment.FAILED')}</Alert>
                    <Button
                      variant="secondary"
                      onClick={async () => {
                        try {
                          const next = await api<Payment>('/me/payments', { body: { orderId: p.order!.id } });
                          if (next.status === 'FAILED') setNotice({ tone: 'error', text: next.failureReason ?? t('status.payment.FAILED') });
                        } catch (e) {
                          setNotice({ tone: 'error', text: e instanceof ApiError ? e.message : t('common.errorGeneric') });
                        }
                        void reload();
                      }}
                    >
                      {t('payments.retry')}
                    </Button>
                  </div>
                )}
                <CancelOrder p={p} onDone={(m) => { setNotice(m); void reload(); }} />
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
