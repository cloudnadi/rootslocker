import { addDays } from '../lib/clock';
import type { Deps } from './context';
import { notify } from './notifications';

/**
 * Daily job (EventBridge schedule): reminds customers whose free storage period ends soon.
 * Idempotent per item and deadline: a `storage.reminder.sent` audit entry records each reminder.
 */
export async function sendStorageReminders(deps: Deps) {
  const config = await deps.repos.config.get();
  const now = deps.clock.now();
  const horizon = addDays(now, config.storageReminderDaysBefore).toISOString();
  let sent = 0;
  let cursor: string | undefined;
  do {
    const page = await deps.repos.items.listByStatus('STORED', { limit: 100, cursor });
    for (const item of page.items) {
      if (!item.storageDeadline || item.storageDeadline > horizon || item.storageDeadline < now.toISOString()) continue;
      const already = (await deps.repos.audit.forEntity('LOCKER_ITEM', item.id)).some(
        (a) => a.action === 'storage.reminder.sent' && (a.newValue as { deadline?: string })?.deadline === item.storageDeadline,
      );
      if (already) continue;
      await notify(deps, item.userId, 'STORAGE_PERIOD_APPROACHING', { item: item.productName, deadline: item.storageDeadline.slice(0, 10) }, '/account/locker/');
      await deps.repos.audit.add({
        id: `${item.id}-${item.storageDeadline}`,
        actorId: 'system',
        actorType: 'SYSTEM',
        action: 'storage.reminder.sent',
        entityType: 'LOCKER_ITEM',
        entityId: item.id,
        subjectUserId: item.userId,
        newValue: { deadline: item.storageDeadline },
        timestamp: now.toISOString(),
      });
      sent++;
    }
    cursor = page.nextCursor;
  } while (cursor);
  return { sent };
}
