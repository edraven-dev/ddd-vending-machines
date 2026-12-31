import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { EntityNotFoundException, UnitOfWork } from '@vending-machines/shared/application';
import { HeadOfficeRepository } from '../../domain/head-office.repository';
import { allSettledOrThrow } from '../all-settled-or-throw';
import { AtmGateway } from '../ports/atm.gateway';
import { SnackMachineGateway } from '../ports/snack-machine.gateway';
import { DeleteHeadOfficeCommand } from './delete-head-office.command';

@CommandHandler(DeleteHeadOfficeCommand)
export class DeleteHeadOfficeHandler implements ICommandHandler<DeleteHeadOfficeCommand, void> {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly headOfficeRepository: HeadOfficeRepository,
    private readonly atmGateway: AtmGateway,
    private readonly snackMachineGateway: SnackMachineGateway,
  ) {}

  async execute({ id }: DeleteHeadOfficeCommand) {
    const headOffice = await this.unitOfWork.run(async () => this.headOfficeRepository.findOne(id));
    if (!headOffice) {
      throw new EntityNotFoundException(`Head office with id ${id.value} not found`);
    }

    const atmIds = [...headOffice.atmIds, headOffice.pendingAtmId].filter((atmId) => atmId !== null);
    const snackMachineIds = [...headOffice.snackMachineIds, headOffice.pendingSnackMachineId].filter(
      (snackMachineId) => snackMachineId !== null,
    );
    await allSettledOrThrow([
      ...atmIds.map((atmId) => this.atmGateway.delete(atmId)),
      ...snackMachineIds.map((snackMachineId) => this.snackMachineGateway.delete(snackMachineId)),
    ]);

    headOffice.delete();
    await this.unitOfWork.run(async () => this.headOfficeRepository.delete(headOffice));
  }
}
