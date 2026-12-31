import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { found, UnitOfWork } from '@vending-machines/shared/application';
import { SnackMachineRepository } from '../../domain/snack-machine.repository';
import { LoadSnacksCommand } from './load-snacks.command';

@CommandHandler(LoadSnacksCommand)
export class LoadSnacksHandler implements ICommandHandler<LoadSnacksCommand, void> {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly snackMachineRepository: SnackMachineRepository,
  ) {}

  execute({ id, position, quantity }: LoadSnacksCommand) {
    return this.unitOfWork.run(async () => {
      const snackMachine = found(await this.snackMachineRepository.findOne(id, { lock: true }), 'Snack machine', id);
      const snackPile = snackMachine.getSnackPile(position);
      snackMachine.loadSnacks(position, snackPile.addQuantity(quantity));
      await this.snackMachineRepository.save(snackMachine);
    });
  }
}
