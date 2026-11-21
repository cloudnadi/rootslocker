'use client';

import { storageWarning } from '@rootslocker/shared';
import { Badge } from '@/components/ui';
import { t } from '@/i18n';

/** A warning badge when free storage ends within 7 days (or already has). Only for items waiting in the locker. */
export function StorageBadge({ deadline }: { deadline?: string }) {
  const w = storageWarning(deadline);
  if (!w) return null;
  const key = w.level === 'ended' ? 'storageEnded' : w.daysLeft <= 0 ? 'storageToday' : w.daysLeft === 1 ? 'storageTomorrow' : 'storageSoon';
  return (
    <span data-testid="storage-warning" data-level={w.level}>
      <Badge tone={w.level === 'soon' ? 'accent' : 'red'}>{t(`locker.fields.${key}`, { days: w.daysLeft })}</Badge>
    </span>
  );
}
