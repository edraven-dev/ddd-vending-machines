import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject, Logger } from '@nestjs/common';
import { Inbox } from '@vending-machines/events/inbox';
import type { Job } from 'bullmq';
import { PRUNE_INBOX_QUEUE_NAME } from '../config/bull.config';

const INBOX_RETENTION_DAYS = 30;

@Processor(PRUNE_INBOX_QUEUE_NAME)
export class PruneInboxProcessor extends WorkerHost {
  constructor(@Inject(Inbox) private readonly inbox: Inbox) {
    super();
  }

  async process(): Promise<void> {
    const cutoff = new Date(Date.now() - INBOX_RETENTION_DAYS * 24 * 60 * 60 * 1_000);
    const deleted = await this.inbox.prune(cutoff);

    Logger.log(`Pruned ${deleted} inbox records processed before ${cutoff.toISOString()}`, this.constructor.name);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Pick<Job, 'id' | 'name' | 'data'>, error: Error): void {
    Logger.error(
      `Processing job ${job.id} of type ${job.name} with data ${JSON.stringify(
        job.data,
      )} failed with error: ${error.message}\n${error.stack}`,
      this.constructor.name,
    );
  }
}
