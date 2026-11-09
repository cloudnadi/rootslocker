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

/** How long after receiving a parcel without photos before staff are told. */
export const PHOTO_ALERT_AFTER_HOURS = 24;

/**
 * Daily job: parcels received more than PHOTO_ALERT_AFTER_HOURS ago that still have no photos (and were not
 * received with a recorded reason) are listed in one e-mail to the staff alert addresses. Each item is
 * alerted once (a `locker_item.photos_missing.alerted` audit entry), so the job never repeats itself.
 */
export async function alertMissingPhotos(deps: Deps) {
  const config = await deps.repos.config.get();
  const cutoff = deps.clock.now().getTime() - PHOTO_ALERT_AFTER_HOURS * 3_600_000;
  const missing: { id: string; productName: string; lockerId: string; receivedAt: string }[] = [];
  for (const status of ['RECEIVED', 'INSPECTION_PENDING', 'STORED'] as const) {
    let cursor: string | undefined;
    do {
      const page = await deps.repos.items.listByStatus(status, { limit: 100, cursor });
      for (const item of page.items) {
        if (item.photos.length || item.photoOverride || !item.receivedAt || Date.parse(item.receivedAt) > cutoff) continue;
        const history = await deps.repos.audit.forEntity('LOCKER_ITEM', item.id);
        if (history.some((a) => a.action === 'locker_item.photos_missing.alerted')) continue;
        missing.push({ id: item.id, productName: item.productName, lockerId: item.lockerId, receivedAt: item.receivedAt });
      }
      cursor = page.nextCursor;
    } while (cursor);
  }
  if (!missing.length) return { missing: 0, emailed: 0 };
  let emailed = 0;
  for (const to of config.enquiryAlertEmails) {
    try {
      await deps.email.send({
        to,
        subject: `[RootsLocker] ${missing.length} received parcel(s) have no photos`,
        text: [
          `These parcels were received more than ${PHOTO_ALERT_AFTER_HOURS} hours ago and still have no photos. We tell customers we photograph every parcel on arrival.`,
          '',
          ...missing.map((m) => `${m.lockerId} · ${m.productName} · received ${m.receivedAt.slice(0, 10)} · /admin/lockers/item/?id=${m.id}`),
          '',
          'Add photos on the item page, or record why none can be taken.',
        ].join('\n'),
      });
      emailed++;
    } catch {
      /* one bad address must not stop the others or the job */
    }
  }
  const now = deps.clock.now().toISOString();
  for (const m of missing) {
    await deps.repos.audit.add({ id: `${m.id}-photos-missing`, actorId: 'system', actorType: 'SYSTEM', action: 'locker_item.photos_missing.alerted', entityType: 'LOCKER_ITEM', entityId: m.id, newValue: { receivedAt: m.receivedAt }, timestamp: now });
  }
  return { missing: missing.length, emailed };
}
