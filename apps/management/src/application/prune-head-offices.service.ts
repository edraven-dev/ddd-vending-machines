import { Injectable, Logger } from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import { UnitOfWork } from '@vending-machines/shared/application';
import { HeadOfficeRepository } from '../domain/head-office.repository';
import { DeleteHeadOfficeCommand } from './commands/delete-head-office.command';

@Injectable()
export class PruneHeadOfficesService {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly commandBus: CommandBus,
    private readonly headOfficeRepository: HeadOfficeRepository,
    private readonly logger: Logger,
  ) {}

  async pruneExpired(): Promise<void> {
    const headOffices = await this.unitOfWork.run(async () => this.headOfficeRepository.findExpired(new Date()));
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
