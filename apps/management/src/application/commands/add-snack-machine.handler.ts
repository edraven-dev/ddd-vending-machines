import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import type { Id } from '@vending-machines/shared';
import { EntityNotFoundException, UnitOfWork } from '@vending-machines/shared/application';
import type { HeadOffice, NewMachine } from '../../domain/head-office';
import { HeadOfficeRepository } from '../../domain/head-office.repository';
import { SnackMachineGateway } from '../ports/snack-machine.gateway';
import { AddSnackMachineCommand } from './add-snack-machine.command';

@CommandHandler(AddSnackMachineCommand)
export class AddSnackMachineHandler implements ICommandHandler<AddSnackMachineCommand, NewMachine> {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly headOfficeRepository: HeadOfficeRepository,
    private readonly snackMachineGateway: SnackMachineGateway,
  ) {}

  // The head office stores the id first. If a later step fails, the next command goes on with the same snack machine
  async execute({ id }: AddSnackMachineCommand) {
    const snackMachine = await this.change(id, (headOffice) => headOffice.startAddingSnackMachine());
    await this.snackMachineGateway.create(snackMachine.id, snackMachine.number);
    await this.change(id, (headOffice) => headOffice.finishAddingSnackMachine(snackMachine.id));
    return snackMachine;
  }

  private change<T>(id: Id, change: (headOffice: HeadOffice) => T): Promise<T> {
    return this.unitOfWork.run(async () => {
      const headOffice = await this.headOfficeRepository.findOne(id, { lock: true });
      if (!headOffice) {
        throw new EntityNotFoundException(`Head office with id ${id.value} not found`);
      }

      const result = change(headOffice);
      await this.headOfficeRepository.save(headOffice);
      return result;
    });
  }
}
