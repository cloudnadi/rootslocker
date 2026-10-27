'use client';

import Link from 'next/link';
import type { NextAction, ShoppingRequest } from '@rootslocker/shared';
import { DataTable, EmptyState, ErrorState, LinkButton, Loading, PageHeader, StatusBadge, Td } from '@/components/ui';
import { t } from '@/i18n';
import { useApi } from '@/lib/api';
import { date } from '@/lib/format';

export default function ShoppingRequestsPage() {
  const { data, error, loading, reload } = useApi<{ items: (ShoppingRequest & { nextAction: NextAction })[] }>('/me/shopping-requests');
  return (
    <>
      <PageHeader title={t('shopping.title')} actions={<LinkButton href="/account/shopping-requests/new/" variant="accent">{t('shopping.new')}</LinkButton>} />
      {loading ? <Loading /> : error ? <ErrorState error={error} onRetry={reload} /> : !data?.items.length ? (
        <EmptyState title={t('shopping.empty')} action={<LinkButton href="/account/shopping-requests/new/">{t('services.personalShopper.cta')}</LinkButton>} />
      ) : (
        <DataTable head={[t('shopping.requestNumber'), t('shopping.items'), t('common.status'), t('common.whatNext'), t('common.date')]}>
          {data.items.map((r) => (
            <tr key={r.id}>
              <Td><Link className="font-semibold underline" href={`/account/shopping-requests/view/?id=${r.id}`}>{r.requestNumber}</Link></Td>
              <Td>{r.items.map((i) => i.productName).join(', ')}</Td>
              <Td><StatusBadge entity="shopping" status={r.status} /></Td>
              <Td className={r.nextAction.customerMustAct ? 'font-semibold text-accent-800' : 'text-charcoal-600'}>{t(r.nextAction.key)}</Td>
              <Td>{date(r.createdAt)}</Td>
            </tr>
          ))}
        </DataTable>
      )}
    </>
  );
}
