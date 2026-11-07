import type { Deps } from './context';
import { notify } from './notifications';

export type ReminderStage = 'FIRST' | 'FINAL';

const DAY_MS = 86_400_000;
const utcDay = (d: Date) => Math.floor(d.getTime() / DAY_MS);

/**
 * Which reminder is due for an item whose free storage ends at `deadline`: the first one when it is
 * `firstDaysBefore` days away or closer (7 by default), the final one when it ends tomorrow. Whole calendar days (UTC),
 * so the daily run at 09:00 IST always lands on "7 days before" and "1 day before". Nothing once it has ended.
 */
export function dueReminderStage(deadline: string, now: Date, firstDaysBefore = 7): ReminderStage | undefined {
  const end = new Date(deadline);
  if (Number.isNaN(end.getTime()) || end.getTime() < now.getTime()) return undefined;
  const daysLeft = utcDay(end) - utcDay(now);
  if (daysLeft <= 1) return 'FINAL';
  if (firstDaysBefore > 1 && daysLeft <= firstDaysBefore) return 'FIRST';
  return undefined;
}

/**
 * Daily job (EventBridge schedule, 09:00 IST): e-mails customers 7 days and 1 day before an item's free storage ends
 * (the 7 comes from the "storage reminder days" setting). Idempotent per item, deadline and reminder: each one is
 * recorded as a `storage.reminder.sent` audit entry, so running the job twice, or after a delay, never repeats an
 * e-mail. A customer whose deadline is already inside the final day only gets the final reminder.
 */
export async function sendStorageReminders(deps: Deps) {
  const config = await deps.repos.config.get();
  const now = deps.clock.now();
  let sent = 0;
  let cursor: string | undefined;
  do {
    const page = await deps.repos.items.listByStatus('STORED', { limit: 100, cursor });
    for (const item of page.items) {
      if (!item.storageDeadline) continue;
      const stage = dueReminderStage(item.storageDeadline, now, config.storageReminderDaysBefore);
      if (!stage) continue;
      const history = await deps.repos.audit.forEntity('LOCKER_ITEM', item.id);
      const done = (s: ReminderStage) =>
        history.some((a) => a.action === 'storage.reminder.sent' && (a.newValue as { deadline?: string; stage?: ReminderStage })?.deadline === item.storageDeadline && ((a.newValue as { stage?: ReminderStage }).stage ?? 'FIRST') === s);
      if (done(stage)) continue;
      const vars = { item: item.productName, deadline: item.storageDeadline.slice(0, 10) };
      await notify(deps, item.userId, stage === 'FINAL' ? 'STORAGE_PERIOD_ENDING_TOMORROW' : 'STORAGE_PERIOD_APPROACHING', vars, '/account/locker/');
      await deps.repos.audit.add({
        id: `${item.id}-${item.storageDeadline}-${stage}`,
        actorId: 'system',
        actorType: 'SYSTEM',
        action: 'storage.reminder.sent',
        entityType: 'LOCKER_ITEM',
        entityId: item.id,
        subjectUserId: item.userId,
        newValue: { deadline: item.storageDeadline, stage },
        timestamp: now.toISOString(),
      });
      sent++;
    }
    cursor = page.nextCursor;
  } while (cursor);
  return { sent };
}
