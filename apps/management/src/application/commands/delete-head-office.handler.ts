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
    const headOffice = await this.unitOfWork.run(async () => this.headOfficeRepository.findOne(id, { lock: true }));
    if (!headOffice) {
      throw new EntityNotFoundException(`Head office with id ${id.value} not found`);
    }

    await allSettledOrThrow([
      ...headOffice.atmIds.map((atmId) => this.atmGateway.delete(atmId)),
      ...headOffice.snackMachineIds.map((snackMachineId) => this.snackMachineGateway.delete(snackMachineId)),
    ]);

    headOffice.delete();
    await this.unitOfWork.run(async () => this.headOfficeRepository.delete(headOffice));
  }
}
