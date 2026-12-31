import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { UnitOfWork } from '@vending-machines/shared/application';
import type { HeadOffice } from '../../domain/head-office';
import { HeadOfficeFactory } from '../../domain/head-office.factory';
import { HeadOfficeRepository } from '../../domain/head-office.repository';
import { AtmGateway } from '../ports/atm.gateway';
import { SnackMachineGateway } from '../ports/snack-machine.gateway';
import { CreateHeadOfficeCommand } from './create-head-office.command';

@CommandHandler(CreateHeadOfficeCommand)
export class CreateHeadOfficeHandler implements ICommandHandler<CreateHeadOfficeCommand, HeadOffice> {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly headOfficeFactory: HeadOfficeFactory,
    private readonly headOfficeRepository: HeadOfficeRepository,
    private readonly atmGateway: AtmGateway,
    private readonly snackMachineGateway: SnackMachineGateway,
  ) {}

  async execute() {
    const atmId = await this.atmGateway.create();
    const snackMachineId = await this.snackMachineGateway.create().catch(async (error: unknown) => {
      await Promise.allSettled([this.atmGateway.delete(atmId)]);
      throw error;
    });

    const headOffice = this.headOfficeFactory.create(atmId, snackMachineId);
    await this.unitOfWork
      .run(async () => this.headOfficeRepository.save(headOffice))
      .catch(async (error: unknown) => {
        // Even if it was saved, nobody gets to know its id
        await Promise.allSettled([this.atmGateway.delete(atmId), this.snackMachineGateway.delete(snackMachineId)]);
        throw error;
      });
    return headOffice;
  }
}
