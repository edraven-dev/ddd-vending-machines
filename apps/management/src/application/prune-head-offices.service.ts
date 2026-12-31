import { Injectable, Logger } from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import type { Id } from '@vending-machines/shared';
import { UnitOfWork } from '@vending-machines/shared/application';
import { HeadOfficeRepository } from '../domain/head-office.repository';
import { DeleteHeadOfficeCommand } from './commands/delete-head-office.command';

// Each deletion takes a connection to Postgres and one to each machine
const BATCH_SIZE = 10;

@Injectable()
export class PruneHeadOfficesService {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly commandBus: CommandBus,
    private readonly headOfficeRepository: HeadOfficeRepository,
    private readonly logger: Logger,
  ) {}

  async pruneExpired(isClosing: () => boolean): Promise<void> {
    const ids = await this.unitOfWork.run(async () => this.headOfficeRepository.findExpiredIds(new Date()));
    for (let start = 0; start < ids.length && !isClosing(); start += BATCH_SIZE) {
      await this.prune(ids.slice(start, start + BATCH_SIZE));
    }
  }

  private async prune(ids: Id[]): Promise<void> {
    const results = await Promise.allSettled(ids.map((id) => this.commandBus.execute(new DeleteHeadOfficeCommand(id))));

    results.forEach((result, index) => {
      if (result.status === 'rejected') {
        this.logger.warn(
          `Head office ${ids[index].value} not pruned, retrying on the next run: ${String(result.reason)}`,
        );
      }
    });
  }
}
