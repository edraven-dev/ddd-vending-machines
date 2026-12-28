import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { UnitOfWork } from '@vending-machines/shared/application';
import { SnackMachineRepository } from '../../domain/snack-machine.repository';
import { DeleteSnackMachineCommand } from './delete-snack-machine.command';

@CommandHandler(DeleteSnackMachineCommand)
export class DeleteSnackMachineHandler implements ICommandHandler<DeleteSnackMachineCommand, void> {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly snackMachineRepository: SnackMachineRepository,
  ) {}

  execute({ id }: DeleteSnackMachineCommand) {
    return this.unitOfWork.run(async () => {
      const snackMachine = await this.snackMachineRepository.findOne(id, { lock: true });
      if (!snackMachine) {
        return;
      }

      snackMachine.delete();
      await this.snackMachineRepository.delete(snackMachine);
    });
  }
}
