'use client';

import type { Payment } from '@rootslocker/shared';
import { Alert, Button, Card, EmptyState, ErrorState, Loading, PageHeader, StatusBadge } from '@/components/ui';
import { t } from '@/i18n';
import { api, useApi } from '@/lib/api';
import { date, money } from '@/lib/format';

type Row = Payment & { order?: { id: string; orderNumber: string; transactionType: string; status: string } };

export default function PaymentsPage() {
  const { data, error, loading, reload } = useApi<{ items: Row[] }>('/me/payments');
  return (
    <>
      <PageHeader title={t('payments.title')} />
      {loading ? <Loading /> : error ? <ErrorState error={error} onRetry={reload} /> : !data?.items.length ? <EmptyState title={t('payments.empty')} /> : (
        <ul className="space-y-4">
          {data.items.map((p) => (
            <li key={p.id}>
              <Card>
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <p className="text-xs uppercase tracking-wider text-charcoal-600">{t('payments.paymentId')} {p.paymentId}</p>
                    <p className="mt-1 text-2xl font-bold">{money(p.amount)}</p>
                    <p className="text-sm text-charcoal-600">{t('payments.order')} {p.order?.orderNumber} · {date(p.createdAt, true)}</p>
                  </div>
                  <StatusBadge entity="payment" status={p.status} />
                </div>
                {p.status === 'PENDING' && p.nextAction?.type === 'INSTRUCTIONS' && (
                  <div className="mt-4"><Alert tone="warning">{t('payments.manualInstructions')}</Alert></div>
                )}
                {p.status === 'PENDING' && p.nextAction?.type === 'REDIRECT' && p.nextAction.url?.startsWith('https://') && (
                  <a href={p.nextAction.url} className="mt-4 inline-block rounded-full bg-gold-400 px-5 py-2 font-semibold">{t('quotations.approvePay')}</a>
                )}
                {p.status === 'FAILED' && p.order && (
                  <div className="mt-4 flex items-center gap-3">
                    <Alert tone="error">{p.failureReason ?? t('status.payment.FAILED')}</Alert>
                    <Button variant="secondary" onClick={async () => { await api('/me/payments', { body: { orderId: p.order!.id } }); void reload(); }}>{t('payments.retry')}</Button>
                  </div>
                )}
                {p.refundedAmount > 0 && <p className="mt-3 text-sm">{t('payments.refunded')}: {money({ amount: p.refundedAmount, currency: p.amount.currency })}</p>}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
