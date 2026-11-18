'use client';

import { EmptyState, ErrorState, LinkButton, Loading, PageHeader } from '@/components/ui';
import { t } from '@/i18n';
import { useApi } from '@/lib/api';
import { noSelectionView } from '@/lib/shipments-new';
import type { CustomerItem } from './types';

/** Shown on /account/shipments/new/ when no items were selected: a friendly empty state, or a pointer back to My Locker. */
export function NoItemsSelected() {
  const items = useApi<{ items: CustomerItem[] }>('/me/locker/items');
  const view = noSelectionView(items);
  if (view === 'loading') return <Loading />;
  if (view === 'error') return <ErrorState error={items.error} onRetry={items.reload} />;
  return (
    <>
      <PageHeader title={t('shipments.newTitle')} />
      {view === 'empty' ? (
        <EmptyState
          title={t('shipments.nothingToShip')}
          action={
            <div className="flex flex-wrap justify-center gap-3">
              <LinkButton href="/account/locker/">{t('shipments.goToLocker')}</LinkButton>
              <LinkButton href="/account/packages/new/" variant="secondary">{t('locker.expectPackage')}</LinkButton>
            </div>
          }
        />
      ) : (
        <EmptyState
          title={`${t('locker.selectForShipping')}. ${t('shipments.chooseInLocker')}`}
          action={<LinkButton href="/account/locker/?ship=1">{t('shipments.goToLocker')}</LinkButton>}
        />
      )}
    </>
  );
}
