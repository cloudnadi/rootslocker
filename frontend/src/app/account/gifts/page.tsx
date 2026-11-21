'use client';

import Link from 'next/link';
import type { GiftOrder, NextAction } from '@rootslocker/shared';
import type { PublicProduct } from '@/lib/products';
import { DataTable, EmptyState, ErrorState, LinkButton, Loading, PageHeader, StatusBadge, Td } from '@/components/ui';
import { t } from '@/i18n';
import { useApi } from '@/lib/api';
import { date } from '@/lib/format';

export default function GiftsPage() {
  const { data, error, loading, reload } = useApi<{ items: (GiftOrder & { nextAction: NextAction })[] }>('/me/gift-orders');
  // "Explore gift hampers" is only offered while there are hampers to explore.
  const hampers = useApi<{ items: PublicProduct[] }>('/public/products?kind=HAMPER', 'public');
  const hasHampers = !!hampers.data?.items.length;
  return (
    <>
      <PageHeader title={t('gifts.account.title')} actions={<LinkButton href="/account/gifts/new/" variant="accent">{t('gifts.account.new')}</LinkButton>} />
      {loading ? <Loading /> : error ? <ErrorState error={error} onRetry={reload} /> : !data?.items.length ? (
        <EmptyState title={t('gifts.account.empty')} action={hasHampers ? <LinkButton href="/gift-hampers/">{t('gifts.homeCta')}</LinkButton> : undefined} />
      ) : (
        <DataTable head={[t('gifts.account.number'), t('gifts.account.hamper'), t('gifts.account.to'), t('common.status'), t('common.whatNext'), t('common.date')]}>
          {data.items.map((g) => (
            <tr key={g.id}>
              <Td><Link className="font-semibold underline" href={`/account/gifts/view/?id=${g.id}`}>{g.giftOrderNumber}</Link></Td>
              <Td>{g.quantity} × {g.productName}</Td>
              <Td>{g.recipient.name}<p className="text-xs text-charcoal-600">{g.recipient.city}, {g.recipient.country}</p></Td>
              <Td><StatusBadge entity="gift" status={g.status} /></Td>
              <Td className={g.nextAction.customerMustAct ? 'font-semibold text-accent-800' : 'text-charcoal-600'}>{t(g.nextAction.key)}</Td>
              <Td>{date(g.createdAt)}</Td>
            </tr>
          ))}
        </DataTable>
      )}
    </>
  );
}
