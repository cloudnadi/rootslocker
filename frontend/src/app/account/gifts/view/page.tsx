'use client';

import { useDocumentTitle } from '@/lib/page-title';
import { BilledMoney } from '@/components/account/BilledMoney';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import type { GiftOrder, NextAction, Quotation } from '@rootslocker/shared';
import { GiftCardPreview } from '@/components/account/GiftCardPreview';
import { Alert, Button, Card, DefinitionList, ErrorState, LinkButton, Loading, PageHeader, StatusBadge } from '@/components/ui';
import { NextActionPanel } from '@/components/ui/workflow';
import { t } from '@/i18n';
import { api, useApi } from '@/lib/api';
import { date, inCurrency, inr } from '@/lib/format';

type Detail = GiftOrder & { nextAction: NextAction; quotations: Quotation[] };

function GiftView() {
  const params = useSearchParams();
  const id = params.get('id');
  const { data: g, error, loading, reload } = useApi<Detail>(id ? `/me/gift-orders/${id}` : null);
  useDocumentTitle(g ? `Gift order ${g.giftOrderNumber}` : undefined);
  if (loading) return <Loading />;
  if (error || !g) return <ErrorState error={error} onRetry={reload} />;
  const r = g.recipient;
  const openQuote = g.quotations.find((q) => q.status === 'SENT');
  const cancellable = ['REQUESTED', 'QUOTATION_PENDING', 'QUOTATION_SENT', 'PENDING_PAYMENT'].includes(g.status);
  return (
    <>
      <PageHeader title={`${t('gifts.account.number')} ${g.giftOrderNumber}`} intro={g.status === 'REQUESTED' ? g.productName : `${g.quantity} × ${g.productName}`} actions={<StatusBadge entity="gift" status={g.status} />} />
      {params.get('created') && <div className="mb-6"><Alert tone="success">{t(g.status === 'REQUESTED' ? 'gifts.account.requested' : 'gifts.account.placed', { ref: g.giftOrderNumber })}</Alert></div>}
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          <Card>
            <DefinitionList rows={[
              [t('gifts.account.to'), `${r.name} · ${r.phone}`],
              [t('shipments.destination'), `${r.line1}${r.line2 ? `, ${r.line2}` : ''}, ${r.city} ${r.region} ${r.postalCode}, ${r.country}`],
              [t('gifts.account.deliveryTitle'), g.mode === 'LOCAL' ? t('gifts.account.modeLocal') : t('gifts.account.modeIntl')],
              [t('gifts.account.date'), g.preferredDeliveryDate ? date(g.preferredDeliveryDate) : undefined],
              [t('gifts.account.occasion'), g.occasion ? t(`gifts.occasions.${g.occasion}`) : undefined],
              [t('gifts.account.hidePrices'), g.hidePrices ? t('common.yes') : t('common.no')],
              ...(g.budget ? ([[t('gifts.account.budget'), `${g.budget.amount} ${g.budget.currency}`]] as [string, string][]) : []),
              [t('gifts.account.requestDetails'), g.requestDetails],
              ...(g.mode === 'LOCAL' && g.status !== 'REQUESTED' ? ([[t('common.total'), inr(g.unitPriceInr * g.quantity + g.deliveryFeeInr)]] as [string, string][]) : []),
              [t('gifts.account.trackingNumber'), g.trackingNumber ? `${g.carrierCode ?? ''} ${g.trackingNumber}` : undefined],
            ]} />
          </Card>
          {g.quotations.length > 0 && (
            <Card>
              <h2 className="mb-3 font-bold">{t('quotations.title')}</h2>
              <ul className="space-y-2">
                {g.quotations.map((q) => (
                  <li key={q.id} className="flex items-center justify-between gap-3">
                    <Link className="font-semibold underline" href={`/account/quotations/view/?id=${q.id}`}>{q.quotationNumber}</Link>
                    <span className="flex items-center gap-3"><StatusBadge entity="quotation" status={q.status} /><b><BilledMoney amount={{ amount: q.totalBase, currency: 'INR' }} /></b></span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
        <div className="space-y-4">
          <NextActionPanel entity="gift" status={g.status} nextKey={g.nextAction.key} mustAct={g.nextAction.customerMustAct}>
            {openQuote && <LinkButton variant="accent" href={`/account/quotations/view/?id=${openQuote.id}`}>{t('quotations.approvePay')}</LinkButton>}
            {g.status === 'PENDING_PAYMENT' && <LinkButton variant="accent" href="/account/payments/">{t('account.nav.payments')}</LinkButton>}
            {cancellable && (
              <Button variant="ghost" onClick={async () => { if (confirm(t('gifts.account.cancelConfirm'))) { await api(`/me/gift-orders/${g.id}/cancel`, { body: {} }); void reload(); } }}>
                {t('gifts.account.cancel')}
              </Button>
            )}
          </NextActionPanel>
          <GiftCardPreview to={r.name} message={g.giftMessage ?? ''} from={g.senderName} occasion={g.occasion ? t(`gifts.occasions.${g.occasion}`) : undefined} />
        </div>
      </div>
    </>
  );
}

export default function Page() {
  return <Suspense fallback={<Loading />}><GiftView /></Suspense>;
}
