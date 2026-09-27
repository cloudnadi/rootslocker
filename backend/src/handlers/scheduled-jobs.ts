import { getDeps } from '../container';
import { logger } from '../lib/logger';
import { sendStorageReminders } from '../services/jobs';

/** Invoked daily by an EventBridge schedule. */
export const handler = async () => {
  const result = await sendStorageReminders(getDeps());
  logger.info('storage reminders sent', result);
  return result;
};
