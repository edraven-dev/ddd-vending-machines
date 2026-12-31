import { Injectable, Logger } from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import { UnitOfWork } from '@vending-machines/shared/application';
import type { HeadOffice } from '../domain/head-office';
import { HeadOfficeRepository } from '../domain/head-office.repository';
import { DeleteHeadOfficeCommand } from './commands/delete-head-office.command';

// Each deletion takes a connection to Postgres and one to each machine
const BATCH_SIZE = 10;

/**
 * A machine that is still being created when its head office expires has to exist before it is deleted, because deleting
 * an unknown machine does nothing. No create takes an hour.
 */
const PRUNE_AFTER_MS = 3_600_000;

@Injectable()
export class PruneHeadOfficesService {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly commandBus: CommandBus,
    private readonly headOfficeRepository: HeadOfficeRepository,
    private readonly logger: Logger,
  ) {}

  async pruneExpired(isClosing: () => boolean): Promise<void> {
    const before = new Date(Date.now() - PRUNE_AFTER_MS);
    const headOffices = await this.unitOfWork.run(async () => this.headOfficeRepository.findExpired(before));
    for (let start = 0; start < headOffices.length && !isClosing(); start += BATCH_SIZE) {
      await this.prune(headOffices.slice(start, start + BATCH_SIZE));
    }
  }

  private async prune(headOffices: HeadOffice[]): Promise<void> {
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
}
