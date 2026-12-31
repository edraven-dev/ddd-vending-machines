import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import type { Id } from '@vending-machines/shared';
import { UnitOfWork } from '@vending-machines/shared/application';
import { SnackMachineFactory } from '../../domain/snack-machine.factory';
import { SnackMachineRepository } from '../../domain/snack-machine.repository';
import { CreateSnackMachineCommand } from './create-snack-machine.command';

@CommandHandler(CreateSnackMachineCommand)
export class CreateSnackMachineHandler implements ICommandHandler<CreateSnackMachineCommand, Id> {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly snackMachineFactory: SnackMachineFactory,
    private readonly snackMachineRepository: SnackMachineRepository,
  ) {}

  execute() {
    return this.unitOfWork.run(async () => {
      const snackMachine = this.snackMachineFactory.create();
      await this.snackMachineRepository.save(snackMachine);
      return snackMachine.id;
    });
  }
}
