import type { AppNotification, NotificationChannel, NotificationEvent, UserProfile } from '@rootslocker/shared';
import { newId } from '../lib/ids';
import { logger } from '../lib/logger';
import type { Deps } from './context';
import { DEFAULT_TEMPLATES, render } from './notification-templates';

/**
 * Additional channels (SMS, WhatsApp Business) plug in here. They are not enabled in the MVP;
 * a sender is only invoked when registered AND the customer opted in.
 */
export interface NotificationChannelSender {
  channel: Exclude<NotificationChannel, 'EMAIL' | 'IN_APP'>;
  send(params: { user: UserProfile; subject: string; body: string; event: NotificationEvent }): Promise<void>;
}

export async function notify(
  deps: Deps,
  userId: string,
  event: NotificationEvent,
  vars: Record<string, string | number | undefined> = {},
  link?: string,
): Promise<AppNotification | undefined> {
  const user = await deps.repos.users.get(userId);
  if (!user) return undefined;
  const config = await deps.repos.config.get();
  const tpl = config.notificationTemplates[event] ?? DEFAULT_TEMPLATES[event];
  const allVars = { name: user.fullName, lockerId: user.lockerId, ...vars };
  const title = render(tpl.subject, allVars);
  const body = render(tpl.body, allVars);
  const prefs = user.notificationPreferences;
  const channels: NotificationChannel[] = ['IN_APP'];
  const now = deps.clock.now().toISOString();

  const notification: AppNotification = {
    id: newId(),
    userId,
    event,
    title,
    body,
    link,
    channels,
    createdAt: now,
    updatedAt: now,
    version: 1,
  };

  // Delivery failures must never break the business operation that triggered them.
  if (prefs.email && user.email) {
    try {
      await deps.email.send({
        to: user.email,
        subject: title,
        text: `${body}\n\n${link ? `${deps.settings.appUrl}${link}\n\n` : ''}— RootsLocker`,
      });
      channels.push('EMAIL');
    } catch (err) {
      logger.error('email notification failed', { event, err });
    }
  }
  for (const sender of deps.extraChannels) {
    const optedIn = sender.channel === 'SMS' ? prefs.sms : prefs.whatsapp;
    if (!optedIn) continue;
    try {
      await sender.send({ user, subject: title, body, event });
      channels.push(sender.channel);
    } catch (err) {
      logger.error('notification channel failed', { channel: sender.channel, event, err });
    }
  }
  await deps.repos.notifications.create(notification);
  return notification;
}

export async function markRead(deps: Deps, userId: string, id: string) {
  const n = await deps.repos.notifications.getOwned(id, userId, 'Notification');
  if (n.readAt) return n;
  return deps.repos.notifications.save({ ...n, readAt: deps.clock.now().toISOString() });
}

export async function markAllRead(deps: Deps, userId: string) {
  const page = await deps.repos.notifications.listByOwner(userId, { limit: 100 });
  let count = 0;
  for (const n of page.items) {
    if (n.readAt) continue;
    await deps.repos.notifications.save({ ...n, readAt: deps.clock.now().toISOString() });
    count++;
  }
  return { updated: count };
}
