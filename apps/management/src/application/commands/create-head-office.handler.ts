import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { UnitOfWork } from '@vending-machines/shared/application';
import type { HeadOffice } from '../../domain/head-office';
import { HeadOfficeFactory } from '../../domain/head-office.factory';
import { HeadOfficeRepository } from '../../domain/head-office.repository';
import { allSettledOrThrow } from '../all-settled-or-throw';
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

  async execute({ id }: CreateHeadOfficeCommand) {
    const headOffice = this.headOfficeFactory.create(id);
    const atmOperationId = headOffice.startAddingAtm();
    const snackMachineOperationId = headOffice.startAddingSnackMachine();
    await this.save(headOffice);

    try {
      const [atmId, snackMachineId] = await allSettledOrThrow([
        this.atmGateway.create(atmOperationId),
        this.snackMachineGateway.create(snackMachineOperationId),
      ]);
      headOffice.finishAddingAtm(atmId);
      headOffice.finishAddingSnackMachine(snackMachineId);
      await this.save(headOffice);
    } catch (error) {
      await this.expireAndRethrow(headOffice, error);
    }
    return headOffice;
  }

  private async expireAndRethrow(headOffice: HeadOffice, error: unknown): Promise<never> {
    headOffice.expire();
    await this.save(headOffice);
    throw error;
  }

  private save(headOffice: HeadOffice): Promise<void> {
    return this.unitOfWork.run(async () => this.headOfficeRepository.save(headOffice));
  }
}
