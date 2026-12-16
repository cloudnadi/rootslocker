'use client';

import { BilledMoney } from '@/components/account/BilledMoney';
import Link from 'next/link';
import { customerFacingLines, type Quotation } from '@rootslocker/shared';
import { EmptyState, ErrorState, Loading, PageHeader, StatusBadge } from '@/components/ui';
import { t } from '@/i18n';
import { useApi } from '@/lib/api';
import { date, inr } from '@/lib/format';

/** One quotation. Open it to see the cost breakdown: every line and the total, without leaving the list. */
function QuotationRow({ q }: { q: Quotation }) {
  return (
    <li>
      <details className="group rounded-2xl border border-charcoal-900/10 bg-white shadow-sm" data-testid={`quotation-${q.quotationNumber}`}>
        <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3 p-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent-600">
          <span>
            <Link className="block font-semibold underline" href={`/account/quotations/view/?id=${q.id}`}>{q.quotationNumber}</Link>
            <span className="block text-xs text-charcoal-600">{t(`quotations.subject.${q.subjectType}`)}</span>
          </span>
          <StatusBadge entity="quotation" status={q.status} />
          <span className="font-bold"><BilledMoney amount={{ amount: q.totalBase, currency: 'INR' }} /></span>
          <span className="text-sm text-charcoal-600">{t('quotations.validUntil')}: {date(q.validUntil)}</span>
          <span className="text-sm font-semibold text-navy-800 underline underline-offset-2 group-open:no-underline">{t('quotations.showBreakdown')}</span>
        </summary>
        <div className="border-t border-charcoal-900/10 p-4">
          <table className="w-full text-sm">
            <caption className="sr-only">{t('quotations.lines')} · {q.quotationNumber}</caption>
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
            </tbody>
          </table>
          <p className="mt-2 text-xs text-charcoal-600">{t('quotations.billedNote')}</p>
        </div>
      </details>
    </li>
  );
}

export default function QuotationsPage() {
  const { data, error, loading, reload } = useApi<{ items: Quotation[] }>('/me/quotations');
  return (
    <>
      <PageHeader title={t('quotations.title')} />
      {loading ? <Loading /> : error ? <ErrorState error={error} onRetry={reload} /> : !data?.items.length ? <EmptyState title={t('quotations.empty')} /> : (
        <ul className="space-y-3">{data.items.map((q) => <QuotationRow key={q.id} q={q} />)}</ul>
      )}
    </>
  );
}
