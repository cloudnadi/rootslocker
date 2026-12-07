'use client';

import { useDocumentTitle } from '@/lib/page-title';
import { BilledMoney } from '@/components/account/BilledMoney';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { purchaseSuppliersOf, type LockerItemStatus, type NextAction, type Quotation, type ShoppingRequest } from '@rootslocker/shared';
import { LockerAddressNote } from '@/components/account/LockerAddressNote';
import { RelatedPayment } from '@/components/account/RelatedPayment';
import { Alert, Button, Card, DefinitionList, ErrorState, LinkButton, Loading, PageHeader, StatusBadge } from '@/components/ui';
import { SavedShipCheck } from '@/components/ship-check/ItemShipCheck';
import { NextActionPanel } from '@/components/ui/workflow';
import { t } from '@/i18n';
import { api, useApi } from '@/lib/api';
import { date, inrShort as inr, money } from '@/lib/format';
import { RawImage } from '@/components/ui/RawImage';

type Detail = Omit<ShoppingRequest, 'purchaseDocuments' | 'priceAdjustment'> & {
  nextAction: NextAction;
  quotations: Quotation[];
  referenceImages: { itemId: string; url: string }[];
  lockerItems: { itemId: string; lockerItemId: string; status: LockerItemStatus }[];
  purchaseDocuments?: { id: string; kind: 'INVOICE' | 'PHOTO'; contentType: string; uploadedAt: string; url: string }[];
  priceAdjustment?: { quotedProductInr: number; actualProductInr: number; differenceInr: number; applied: boolean };
  priceTolerancePct?: number;
};

function RequestDetail() {
  const params = useSearchParams();
  const id = params.get('id');
  const { data: r, error, loading, reload } = useApi<Detail>(id ? `/me/shopping-requests/${id}` : null);
  useDocumentTitle(r ? `Request ${r.requestNumber}` : undefined);
  if (loading) return <Loading />;
  if (error || !r) return <ErrorState error={error} onRetry={reload} />;
  const openQuote = r.quotations.find((q) => q.status === 'SENT');
  const cancellable = ['SUBMITTED', 'REVIEWING', 'PRICE_VERIFICATION', 'CUSTOMER_APPROVAL_REQUIRED'].includes(r.status);
  return (
    <>
      <PageHeader title={`${t('shopping.requestNumber')} ${r.requestNumber}`} intro={date(r.createdAt, true)} />
      {['SUBMITTED', 'REVIEWING', 'PRICE_VERIFICATION', 'CUSTOMER_APPROVAL_REQUIRED', 'APPROVED', 'PURCHASE_IN_PROGRESS', 'PURCHASED'].includes(r.status) && <div className="mb-4"><LockerAddressNote /></div>}
      <RelatedPayment subjectType="SHOPPING_REQUEST" subjectId={r.id} />
      {params.get('created') && <div className="mb-6"><Alert tone="success">{t('shopping.submitted', { ref: r.requestNumber })}</Alert></div>}
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-4">
          {r.items.map((i, idx) => (
            <Card key={i.id}>
              <h2 className="font-bold">{idx + 1}. {i.productName}</h2>
              <div className="mt-3">
                <DefinitionList
                  rows={[
                    [t('shopping.productUrl'), i.productUrl ? <a className="break-all text-accent-700 underline" href={i.productUrl} target="_blank" rel="noopener noreferrer nofollow">{i.productUrl}</a> : undefined],
                    [t('shopping.preferredStore'), i.preferredStore],
                    [t('shopping.quantity'), i.quantity],
                    [t('shopping.size'), i.size],
                    [t('shopping.color'), i.color],
                    [t('shopping.brand'), i.brand],
                    [t('shopping.maxBudget'), money(i.maxBudget)],
                    [t('shopping.notes'), i.notes],
                  ]}
                />
              </div>
              {r.referenceImages.filter((x) => x.itemId === i.id).length > 0 && (
                <div className="mt-4 flex gap-2">
                  {r.referenceImages.filter((x) => x.itemId === i.id).map((img) => (
                    <a key={img.url} href={img.url} target="_blank" rel="noopener noreferrer"><RawImage src={img.url} alt="" className="h-20 w-20 rounded-lg object-cover" /></a>
                  ))}
                </div>
              )}
              {i.shipCheck && <div className="mt-3 rounded-xl bg-mist-100 p-3"><SavedShipCheck check={i.shipCheck} /></div>}
              {purchaseSuppliersOf(i) && <p className="mt-3 text-sm font-semibold text-earth-sage">{t('shopping.purchase', { supplier: purchaseSuppliersOf(i) })}</p>}
              {r.lockerItems?.filter((l) => l.itemId === i.id).map((l) => (
                <p key={l.lockerItemId} className="mt-1 text-sm">
                  <Link className="font-semibold underline" href={`/account/locker/item/?id=${l.lockerItemId}`}>{t(l.status === 'EXPECTED' ? 'shopping.onTheWay' : 'shopping.inLocker')}</Link>
                </p>
              ))}
            </Card>
          ))}
          <Alert title={t('shopping.priceNote.title')}>{t('shopping.priceNote.text', { pct: r.priceTolerancePct ?? 5 })}</Alert>
          {(r.purchaseDocuments?.length || r.priceAdjustment) ? (
            <Card>
              <h2 className="mb-3 font-bold">{t('shopping.purchased.title')}</h2>
              {r.priceAdjustment && (
                <p className="mb-4 text-sm" data-testid="price-difference">
                  {t('shopping.purchased.bill', { actual: inr(r.priceAdjustment.actualProductInr), quoted: inr(r.priceAdjustment.quotedProductInr) })}{' '}
                  <strong>
                    {r.priceAdjustment.differenceInr === 0
                      ? t('shopping.purchased.noDifference')
                      : t(r.priceAdjustment.differenceInr > 0 ? (r.priceAdjustment.applied ? 'shopping.purchased.addedDone' : 'shopping.purchased.added') : (r.priceAdjustment.applied ? 'shopping.purchased.deductedDone' : 'shopping.purchased.deducted'), { amount: inr(Math.abs(r.priceAdjustment.differenceInr)) })}
                  </strong>
                </p>
              )}
              {(['INVOICE', 'PHOTO'] as const).map((kind) => {
                const docs = (r.purchaseDocuments ?? []).filter((d) => d.kind === kind);
                if (!docs.length) return null;
                return (
                  <div key={kind} className="mb-3">
                    <h3 className="text-sm font-semibold">{t(kind === 'INVOICE' ? 'shopping.purchased.invoices' : 'shopping.purchased.photos')}</h3>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {docs.map((d, n) => d.contentType.startsWith('image/')
                        ? <a key={d.id} href={d.url} target="_blank" rel="noopener noreferrer"><RawImage src={d.url} alt={t(kind === 'INVOICE' ? 'shopping.purchased.invoiceAlt' : 'shopping.purchased.photoAlt', { n: n + 1 })} className="h-24 w-24 rounded-lg object-cover" /></a>
                        : <a key={d.id} className="text-sm font-semibold text-accent-700 underline" href={d.url} target="_blank" rel="noopener noreferrer">{t('shopping.purchased.invoicePdf', { n: n + 1 })}</a>)}
                    </div>
                  </div>
                );
              })}
            </Card>
          ) : null}
          {r.quotations.length > 0 && (
            <Card>
              <h2 className="mb-3 font-bold">{t('quotations.title')}</h2>
              <ul className="space-y-2">
                {r.quotations.map((q) => (
                  <li key={q.id} className="flex items-center justify-between gap-3">
                    <Link className="font-semibold underline" href={`/account/quotations/view/?id=${q.id}`}>{q.quotationNumber}</Link>
                    <span className="flex items-center gap-3"><StatusBadge entity="quotation" status={q.status} /><span className="font-bold"><BilledMoney amount={{ amount: q.totalBase, currency: 'INR' }} /></span></span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
        <div>
          <NextActionPanel entity="shopping" status={r.status} nextKey={r.nextAction.key} mustAct={r.nextAction.customerMustAct}>
            {openQuote && <LinkButton href={`/account/quotations/view/?id=${openQuote.id}`} variant="accent">{t('quotations.approvePay')}</LinkButton>}
            {r.status === 'APPROVED' && <LinkButton href="/account/payments/" variant="accent">{t('account.nav.payments')}</LinkButton>}
            {cancellable && (
              <Button variant="ghost" onClick={async () => { if (confirm(t('shopping.cancelConfirm'))) { await api(`/me/shopping-requests/${r.id}/cancel`, { body: {} }); void reload(); } }}>
                {t('shopping.cancel')}
              </Button>
            )}
          </NextActionPanel>
        </div>
      </div>
    </>
  );
}

export default function Page() {
  return <Suspense fallback={<Loading />}><RequestDetail /></Suspense>;
}
