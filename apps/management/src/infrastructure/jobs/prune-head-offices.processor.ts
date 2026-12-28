import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { CommandBus } from '@nestjs/cqrs';
import { Job } from 'bullmq';

import { MikroORM } from '@mikro-orm/core';
import { CreateRequestContext } from '@mikro-orm/decorators/legacy';
import { Logger } from '@nestjs/common';
import { DeleteHeadOfficeCommand } from '../../application/commands/delete-head-office.command';
import { HeadOfficeRepository } from '../../domain/head-office.repository';
import { PRUNE_HEAD_OFFICES_QUEUE_NAME } from './bull.config';

@Processor(PRUNE_HEAD_OFFICES_QUEUE_NAME)
export class PruneHeadOfficesProcessor extends WorkerHost {
  constructor(
    private readonly orm: MikroORM, // MikroORM needed for @CreateRequestContext()
    private readonly commandBus: CommandBus,
    private readonly headOfficeRepository: HeadOfficeRepository,
    private readonly logger: Logger,
  ) {
    super();
  }

  @CreateRequestContext()
  async process(): Promise<void> {
    const headOffices = await this.headOfficeRepository.findExpired(new Date());
    const results = await Promise.allSettled(
      headOffices.map((headOffice) => this.commandBus.execute(new DeleteHeadOfficeCommand(headOffice.id))),
    );

    results.forEach((result, index) => {
      if (result.status === 'rejected') {
        this.logger.warn(
          `Head office ${headOffices[index].id.value} not pruned, retrying on the next run: ${String(result.reason)}`,
        );
      }
    });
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
