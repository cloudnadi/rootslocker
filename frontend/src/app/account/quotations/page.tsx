'use client';

import Link from 'next/link';
import type { Quotation } from '@rootslocker/shared';
import { DataTable, EmptyState, ErrorState, Loading, PageHeader, StatusBadge, Td } from '@/components/ui';
import { t } from '@/i18n';
import { useApi } from '@/lib/api';
import { date, inCurrency } from '@/lib/format';

export default function QuotationsPage() {
  const { data, error, loading, reload } = useApi<{ items: Quotation[] }>('/me/quotations');
  return (
    <>
      <PageHeader title={t('quotations.title')} />
      {loading ? <Loading /> : error ? <ErrorState error={error} onRetry={reload} /> : !data?.items.length ? <EmptyState title={t('quotations.empty')} /> : (
        <DataTable head={[t('quotations.number'), t('common.status'), t('common.total'), t('quotations.validUntil')]}>
          {data.items.map((q) => (
            <tr key={q.id}>
              <Td>
                <Link className="font-semibold underline" href={`/account/quotations/view/?id=${q.id}`}>{q.quotationNumber}</Link>
                <p className="text-xs text-charcoal-600">{t(`quotations.subject.${q.subjectType}`)}</p>
              </Td>
              <Td><StatusBadge entity="quotation" status={q.status} /></Td>
              <Td className="font-bold">{inCurrency(q.totalDisplay, q.displayCurrency)}</Td>
              <Td>{date(q.validUntil)}</Td>
            </tr>
          ))}
        </DataTable>
      )}
    </>
  );
}
