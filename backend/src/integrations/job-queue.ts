import { logger } from '../lib/logger';

/**
 * Background work for "Can I ship this?": checking shopping-list items after they are added,
 * when the destination changes, and when an admin edits a rule (stale re-checks). In AWS jobs
 * go to an SQS queue processed by the ship-check-worker Lambda; locally and in tests they run
 * in the same process.
 */
export type ShipCheckJob = { type: 'CHECK_LIST_ITEM'; itemId: string };

export interface JobQueue {
  send(jobs: ShipCheckJob[]): Promise<void>;
}

/** Local/test: runs jobs right after the current request; `drain()` waits for all of them. */
export class InlineJobQueue implements JobQueue {
  private running = new Set<Promise<void>>();

  constructor(private readonly run: (job: ShipCheckJob) => Promise<void>) {}

  async send(jobs: ShipCheckJob[]) {
    for (const job of jobs) {
      const p: Promise<void> = new Promise<void>((resolve) => setImmediate(resolve))
        .then(() => this.run(job))
        .catch((err) => logger.error('ship-check job failed', { err, job }))
        .finally(() => this.running.delete(p));
      this.running.add(p);
    }
  }

  async drain() {
    while (this.running.size) await Promise.all([...this.running]);
  }
}

/** AWS: SQS standard queue (batches of 10). */
export class SqsJobQueue implements JobQueue {
  constructor(private readonly queueUrl: string) {}

  async send(jobs: ShipCheckJob[]) {
    if (!jobs.length) return;
    const { SQSClient, SendMessageBatchCommand } = await import('@aws-sdk/client-sqs');
    const client = new SQSClient({});
    for (let i = 0; i < jobs.length; i += 10) {
      const batch = jobs.slice(i, i + 10);
      const res = await client.send(new SendMessageBatchCommand({
        QueueUrl: this.queueUrl,
        Entries: batch.map((job, n) => ({ Id: String(n), MessageBody: JSON.stringify(job) })),
      }));
      if (res.Failed?.length) throw new Error(`Could not queue ${res.Failed.length} ship-check jobs`);
    }
  }
}
