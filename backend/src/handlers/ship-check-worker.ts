import { getDeps } from '../container';
import type { ShipCheckJob } from '../integrations/job-queue';
import { logger } from '../lib/logger';
import { processShipCheckJob } from '../services/shopping-list';

interface SqsEvent {
  Records: Array<{ messageId: string; body: string }>;
}

/**
 * SQS consumer for "Can I ship this?" background checks (shopping-list items). Failed messages are
 * reported individually so only they are retried; after repeated failures they go to the DLQ.
 */
export async function handler(event: SqsEvent) {
  const batchItemFailures: Array<{ itemIdentifier: string }> = [];
  for (const record of event.Records) {
    try {
      await processShipCheckJob(getDeps(), JSON.parse(record.body) as ShipCheckJob);
    } catch (err) {
      logger.error('ship-check job failed', { err, messageId: record.messageId });
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }
  return { batchItemFailures };
}
