'use client';

import { useDocumentTitle } from '@/lib/page-title';
import { BilledMoney } from '@/components/account/BilledMoney';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { customerFacingLines, type DutyEstimate, type Quotation } from '@rootslocker/shared';
import { RelatedPayment } from '@/components/account/RelatedPayment';
import { OfferCode, OFFER_RETRY_CODES, type OfferSelection } from '@/components/account/OfferCode';
import Link from 'next/link';
import { Alert, Button, Card, Checkbox, ErrorState, LinkButton, Loading, PageHeader, StatusBadge, Textarea } from '@/components/ui';
import { t } from '@/i18n';
import { api, ApiError, useApi } from '@/lib/api';
import { date, inr } from '@/lib/format';
import { usePublicConfig } from '@/lib/public-config';

/** The shipment or shopping request this quotation is for. */
const local = (currency: string | undefined, n: number) => `${currency ?? ''} ${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`.trim();

/** Approximate import duty and tax the recipient pays on arrival: shown apart from the total, never charged by us. */
function QuotationDuty({ duty }: { duty: DutyEstimate }) {
  return (
    <section className="mt-4 rounded-xl border border-charcoal-900/10 bg-mist-100 p-4 text-sm" data-testid="quotation-duty" aria-labelledby="duty-title">
      <h3 id="duty-title" className="mb-2 font-semibold">{t('quotations.duty.title')}</h3>
      {duty.status === 'INCLUDED' && <p>{t('quotations.duty.included')}</p>}
      {duty.status === 'NO_VALUE' && <p>{t('quotations.duty.noValue')}</p>}
      {(duty.status === 'ESTIMATED' || duty.status === 'NONE_DUE') && (
        <>
          {duty.lines.length > 0 && (
            <ul className="space-y-1">
              {duty.lines.map((l, i) => <li key={i} className="flex justify-between gap-3"><span>{l.label}</span><span className="shrink-0 tabular-nums">{local(duty.currency, l.amountLocal)} <span className="text-charcoal-600">(≈ {inr(l.amountInr)})</span></span></li>)}
            </ul>
          )}
          <p className="mt-2 flex justify-between gap-3 border-t border-charcoal-900/10 pt-2 font-semibold">
            <span>{t(duty.status === 'ESTIMATED' ? 'quotations.duty.paidOnArrival' : 'quotations.duty.noneDue')}</span>
            {duty.status === 'ESTIMATED' && <span className="shrink-0 tabular-nums">{local(duty.currency, duty.totalLocal)} <span className="font-normal text-charcoal-600">(≈ {inr(duty.totalInr)})</span></span>}
          </p>
          {duty.reasons.length > 0 && <ul className="mt-2 list-disc pl-4 text-xs text-charcoal-700">{duty.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
        </>
      )}
      <p className="mt-2 text-xs text-charcoal-600">{t('quotations.duty.disclaimer')}</p>
    </section>
  );
}

function QuotationRecords({ q }: { q: Quotation }) {
  const href = q.subjectType === 'SHIPMENT' ? `/account/shipments/view/?id=${q.subjectId}` : q.subjectType === 'SHOPPING_REQUEST' ? `/account/shopping-requests/view/?id=${q.subjectId}` : undefined;
  if (!href) return null;
  return (
    <p className="mb-4 text-sm text-charcoal-800" data-testid="quotation-subject-link">
      {t(q.subjectType === 'SHIPMENT' ? 'quotations.relatedShipment' : 'quotations.relatedShoppingRequest')}: <Link className="font-semibold underline" href={href}>{t(`quotations.subject.${q.subjectType}`)}</Link>
    </p>
  );
}

type PaymentState = {
  orderId: string;
  orderNumber: string;
  orderStatus: string;
  payableInr?: number;
  offer?: { label: string; discountInr: number };
  creditInr?: number;
  latest?: { id: string; paymentId: string; status: string; failureReason?: string };
  holdUntil?: string;
  bankTransfer?: boolean;
  canChangeOffer?: boolean;
};

/**
 * "Change discount code": cancels the unpaid order and reopens the quotation, so the customer approves again with a
 * different code (or one they forgot). Asks for confirmation first; warns customers paying by bank transfer.
 */
function ChangeOffer({ state, onDone }: { state: PaymentState; onDone: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function change() {
    setBusy(true);
    setError(undefined);
    try {
      await api(`/me/orders/${state.orderId}/change-offer`, { method: 'POST', body: {} });
      onDone();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('common.errorGeneric'));
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 border-t border-charcoal-100 pt-4" data-testid="change-offer">
      {!confirming ? (
        <>
          <Button variant="secondary" className="w-full" onClick={() => setConfirming(true)}>{t('offers.change')}</Button>
          <p className="mt-2 text-xs text-charcoal-600">{t('offers.changeHint')}</p>
        </>
      ) : (
        <>
          <p className="text-sm font-semibold">{t('offers.changeConfirm')}</p>
          {state.bankTransfer && <div className="mt-2"><Alert tone="warning">{t('offers.changeBankTransfer')}</Alert></div>}
          {error && <div className="mt-2"><Alert tone="error">{error}</Alert></div>}
          <div className="mt-3 flex gap-2">
            <Button variant="accent" loading={busy} onClick={() => void change()} data-testid="change-offer-confirm">{t('offers.change')}</Button>
            <Button variant="ghost" onClick={() => setConfirming(false)}>{t('offers.changeCancel')}</Button>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * Where payment stands once a quotation is approved, so "Approved" is never read as "Paid". A failed payment, or one
 * that could not be started, gets a "Try again" button that starts a new attempt and opens Payments.
 */
function PaymentStatus({ state, onChange }: { state: PaymentState; onChange: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const latest = state.latest;
  const paid = state.orderStatus !== 'PENDING_PAYMENT' && state.orderStatus !== 'CANCELLED';
  const needsRetry = state.orderStatus === 'PENDING_PAYMENT' && (!latest || latest.status === 'FAILED');

  async function retry() {
    setBusy(true);
    setError(undefined);
    try {
      const p = await api<{ id: string; status: string; failureReason?: string }>('/me/payments', { body: { orderId: state.orderId } });
      // Still failing: nothing changed on the order, so stay here and say so (a reload would only repeat the same message).
      if (p.status === 'FAILED') setError(t('payments.state.stillFailing'));
      else {
        onChange();
        router.push(`/account/payments/#payment-${p.id}`);
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t('common.errorGeneric'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className={needsRetry ? 'border-[#7A3522]/40' : undefined}>
      <div className="flex items-start justify-between gap-3" data-testid="quotation-payment">
        <h2 className="font-bold">{t('payments.state.title')}</h2>
        {latest && <StatusBadge entity="payment" status={latest.status} />}
      </div>
      {paid ? (
        <p className="mt-2 text-sm">{t('payments.state.paid')}</p>
      ) : needsRetry ? (
        <>
          <div className="mt-3"><Alert tone="error">{latest ? t('payments.state.failed', { reason: latest.failureReason ?? t('status.payment.FAILED') }) : t('payments.state.notStarted')}</Alert></div>
          {error && <div className="mt-3"><Alert tone="error">{error}</Alert></div>}
          <Button className="mt-4 w-full" variant="accent" onClick={() => void retry()} loading={busy}>{t('payments.retryNow')}</Button>
        </>
      ) : (
        <>
          <p className="mt-2 text-sm">{t('payments.state.pending')}</p>
          {latest && <LinkButton href={`/account/payments/#payment-${latest.id}`} variant="accent" className="mt-4 w-full">{t('payments.state.goToPayment')}</LinkButton>}
        </>
      )}
      {!paid && state.orderStatus === 'PENDING_PAYMENT' && (state.bankTransfer ? state.offer && <p className="mt-3 text-xs text-charcoal-700">{t('offers.holdNoticeBankTransfer')}</p> : state.holdUntil && <p className="mt-3 text-xs text-charcoal-700" data-testid="offer-hold">{t('offers.holdNotice', { until: date(state.holdUntil, true) })}</p>)}
      {!paid && state.canChangeOffer && <ChangeOffer state={state} onDone={onChange} />}
      <p className="mt-3 text-xs text-charcoal-600">{t('payments.order')} {state.orderNumber}{latest ? ` · ${latest.paymentId}` : ''}</p>
    </Card>
  );
}

function QuotationDetail() {
  const id = useSearchParams().get('id');
  const router = useRouter();
  const { data: q, error, loading, reload } = useApi<Quotation & { payment?: PaymentState }>(id ? `/me/quotations/${id}` : null);
  const { config } = usePublicConfig();
  useDocumentTitle(q ? `Quotation ${q.quotationNumber}` : undefined);
  const [mode, setMode] = useState<'idle' | 'confirm' | 'changes'>('idle');
  const [accepted, setAccepted] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const [done, setDone] = useState<string>();
  const [offer, setOffer] = useState<OfferSelection>({});
  /** Bumped to reload the offer box when the server says the discount changed. */
  const [offerKey, setOfferKey] = useState(0);

  if (loading) return <Loading />;
  if (error || !q) return <ErrorState error={error} onRetry={reload} />;

  async function approve() {
    setBusy(true);
    setErr(undefined);
    try {
      // The exact total/currency the customer saw is sent back and verified server-side.
      // So is the discount from any offer they saw applied (their code, or an automatic offer).
      await api(`/me/quotations/${q!.id}/approve`, {
        body: { confirm: true, acceptTerms: true, expectedTotal: q!.totalDisplay, expectedCurrency: q!.displayCurrency, ...(offer.offerCode ? { offerCode: offer.offerCode } : {}), ...(offer.expectedDiscountInr !== undefined ? { expectedDiscountInr: offer.expectedDiscountInr } : {}), ...(offer.creditInr ? { creditInr: offer.creditInr } : {}) },
      });
      setDone(t('quotations.approved'));
      router.push('/account/payments/');
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : t('common.errorGeneric'));
      if (e instanceof ApiError && e.code === 'QUOTATION_CHANGED') void reload();
      // The offer changed or no longer applies (used up, ended, already used on another order): reload the offer box
      // without the code, so the customer sees what applies now and can confirm again instead of retrying the same code.
      if (e instanceof ApiError && OFFER_RETRY_CODES.has(e.code)) { setOffer({}); setOfferKey((k) => k + 1); }
    } finally {
      setBusy(false);
    }
  }

  async function requestChanges() {
    setBusy(true);
    try {
      await api(`/me/quotations/${q!.id}/request-changes`, { body: { message } });
      setDone(t('quotations.changesSent'));
      setMode('idle');
      void reload();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : t('common.errorGeneric'));
    } finally {
      setBusy(false);
    }
  }

  const offerApplied = q.status === 'APPROVED' ? q.payment?.offer : undefined;
  const creditUsed = q.status === 'APPROVED' ? q.payment?.creditInr : undefined;
  const payable = offerApplied || creditUsed ? q.payment?.payableInr ?? q.totalBase - (offerApplied?.discountInr ?? 0) - (creditUsed ?? 0) : q.totalBase;

  return (
    <>
      <PageHeader title={`${t('quotations.number')} ${q.quotationNumber}`} intro={t(`quotations.subject.${q.subjectType}`)} actions={<StatusBadge entity="quotation" status={q.status} />} />
      <RelatedPayment quotationId={q.id} />
      <QuotationRecords q={q} />
      {done && <div className="mb-6"><Alert tone="success">{done}</Alert></div>}
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <Card>
          <h2 className="mb-4 font-bold">{t('quotations.lines')}</h2>
          <table className="w-full text-sm">
            <caption className="sr-only">{t('quotations.lines')}</caption>
            <tbody className="divide-y divide-charcoal-900/5">
              {customerFacingLines(q.lines).map((l, i) => (
                <tr key={i}>
                  <th scope="row" className="py-2 text-left font-normal">{l.label}{l.estimated && <span className="ml-2 text-xs text-charcoal-500">({t('quotations.estimated')})</span>}</th>
                  <td className="py-2 text-right">{inr(l.amount)}</td>
                </tr>
              ))}
              <tr>
                <th scope="row" className="py-2 text-left font-semibold">{t('quotations.totalBase')}</th>
                <td className="py-2 text-right font-semibold">{inr(q.totalBase)}</td>
              </tr>
              {/* Approved with a discount code or an automatic offer: the discount and what is actually payable (BUG-020). */}
              {offerApplied && (
                <tr data-testid="quotation-discount">
                  <th scope="row" className="py-2 text-left font-normal">{t('offers.discount')}: {offerApplied.label}</th>
                  <td className="py-2 text-right">−{inr(offerApplied.discountInr)}</td>
                </tr>
              )}
              {creditUsed ? (
                <tr data-testid="quotation-credit">
                  <th scope="row" className="py-2 text-left font-normal">{t('credit.title')}</th>
                  <td className="py-2 text-right">−{inr(creditUsed)}</td>
                </tr>
              ) : null}
            </tbody>
          </table>
          <div className="mt-6 flex items-end justify-between rounded-xl bg-navy-800 px-5 py-4 text-mist-50">
            <span className="text-sm">{t(offerApplied || creditUsed ? 'offers.payable' : 'quotations.total')}</span>
            <span className="text-2xl font-bold" data-testid="quotation-total"><BilledMoney amount={{ amount: payable, currency: 'INR' }} /></span>
          </div>
          <p className="mt-2 text-xs text-charcoal-600">{t('quotations.billedNote')}</p>
          {q.dutyEstimate && <QuotationDuty duty={q.dutyEstimate} />}
          {q.subjectType === 'SHOPPING_REQUEST' && (
            <p className="mt-4 rounded-xl bg-mist-100 p-3 text-sm" data-testid="shopper-price-note">{t('quotations.shopperPriceNote', { pct: config.personalShopperPriceTolerancePct ?? 5 })}</p>
          )}
          {q.lines.some((l) => l.code === 'PRICE_ADJUSTMENT') && (
            <p className="mt-4 rounded-xl bg-mist-100 p-3 text-sm" data-testid="price-adjustment-note">{t('quotations.priceAdjustmentNote')}</p>
          )}
          {q.notesToCustomer && <div className="mt-6"><Alert title={t('quotations.notes')}>{q.notesToCustomer}</Alert></div>}
          <p className="mt-4 text-sm text-charcoal-600">{t('quotations.validUntil')}: {date(q.validUntil)}</p>
        </Card>
        <div className="space-y-4">
          {q.status === 'SENT' && mode === 'idle' && (
            <Card className="border-accent-400 bg-accent-50">
              <p className="font-semibold">{t('next.shopping.CUSTOMER_APPROVAL_REQUIRED')}</p>
              <div className="mt-4 flex flex-col gap-2">
                <Button variant="primary" onClick={() => setMode('confirm')}>{t('quotations.approvePay')}</Button>
                <Button variant="secondary" onClick={() => setMode('changes')}>{t('quotations.requestChanges')}</Button>
              </div>
            </Card>
          )}
          {mode === 'confirm' && (
            <Card className="border-accent-400">
              <h2 className="font-bold">{t('quotations.confirmTitle')}</h2>
              <div className="mt-4"><OfferCode key={offerKey} context={{ type: 'QUOTATION', quotationId: q.id }} onChange={setOffer} /></div>
              <p className="mt-4 text-sm">{t('quotations.confirmText', { total: inr(offer.preview?.payableInr ?? q.totalBase) })}</p>
              <div className="mt-4"><Checkbox label={t('quotations.acceptTerms')} checked={accepted} onChange={(e) => setAccepted(e.target.checked)} /></div>
              {err && <div className="mt-3"><Alert tone="error">{err}</Alert></div>}
              <div className="mt-4 flex gap-2">
                <Button onClick={approve} disabled={!accepted} loading={busy}>{t('quotations.confirm')}</Button>
                <Button variant="ghost" onClick={() => setMode('idle')}>{t('common.cancel')}</Button>
              </div>
            </Card>
          )}
          {mode === 'changes' && (
            <Card>
              <Textarea label={t('quotations.requestChanges')} placeholder={t('quotations.changesPlaceholder')} value={message} onChange={(e) => setMessage(e.target.value)} minLength={3} required />
              {err && <div className="mt-3"><Alert tone="error">{err}</Alert></div>}
              <div className="mt-4 flex gap-2">
                <Button onClick={requestChanges} disabled={message.trim().length < 3} loading={busy}>{t('quotations.sendChanges')}</Button>
                <Button variant="ghost" onClick={() => setMode('idle')}>{t('common.cancel')}</Button>
              </div>
            </Card>
          )}
          {q.status === 'APPROVED' && (q.payment ? <PaymentStatus state={q.payment} onChange={() => void reload()} /> : <LinkButton href="/account/payments/" variant="accent">{t('account.nav.payments')}</LinkButton>)}
        </div>
      </div>
    </>
  );
}

export default function Page() {
  return <Suspense fallback={<Loading />}><QuotationDetail /></Suspense>;
}
