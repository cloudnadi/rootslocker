'use client';

import Link from 'next/link';
import type { Payment } from '@rootslocker/shared';
import { t } from '@/i18n';
import { useApi } from '@/lib/api';

type PaymentRow = Payment & { order?: { quotationId?: string; subjectType?: string; subjectId?: string } };

/**
 * "Payment PAY-…" link on a quotation, shipment or shopping request: back to the payment it belongs to, so every
 * record points at the others. Renders nothing until the record has a payment (a quotation not yet approved has none).
 */
export function RelatedPayment({ quotationId, subjectType, subjectId }: { quotationId?: string; subjectType?: 'SHIPMENT' | 'SHOPPING_REQUEST'; subjectId?: string }) {
  const { data } = useApi<{ items: PaymentRow[] }>('/me/payments');
  const payments = (data?.items ?? []).filter((p) => (quotationId && p.order?.quotationId === quotationId) || (subjectId && p.order?.subjectType === subjectType && p.order?.subjectId === subjectId));
  if (!payments.length) return null;
  return (
    <p className="mb-4 text-sm text-charcoal-800" data-testid="related-payments">
      {t('payments.relatedPayment')}:{' '}
      {payments.map((p, i) => (
        <span key={p.id}>
          {i > 0 && ', '}
          <Link className="font-semibold underline" href={`/account/payments/#payment-${p.id}`}>{p.paymentId}</Link>
        </span>
      ))}
    </p>
  );
}
