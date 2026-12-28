import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { PruneHeadOfficesService } from '../../application/prune-head-offices.service';
import { PRUNE_HEAD_OFFICES_QUEUE_NAME } from './bull.config';

@Processor(PRUNE_HEAD_OFFICES_QUEUE_NAME)
export class PruneHeadOfficesProcessor extends WorkerHost {
  constructor(
    private readonly pruneHeadOfficesService: PruneHeadOfficesService,
    private readonly logger: Logger,
  ) {
    super();
  }

  async process(): Promise<void> {
    await this.pruneHeadOfficesService.pruneExpired();
  }

  @OnWorkerEvent('active')
  onActive(job: Job): void {
    this.logger.debug(`Processing job ${job.id} of type ${job.name} with data ${JSON.stringify(job.data)}...`);
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job, error: Error): void {
    this.logger.error(
      `Processing job ${job.id} of type ${job.name} with data ${JSON.stringify(job.data)} failed with error: ${error.message}`,
      error,
    );
  }
}
