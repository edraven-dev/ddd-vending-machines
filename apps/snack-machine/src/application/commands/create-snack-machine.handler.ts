import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { type Id, Money } from '@vending-machines/shared';
import { UnitOfWork } from '@vending-machines/shared/application';
import Currency from 'currency.js';
import { Snack } from '../../domain/snack';
import { SnackMachineFactory } from '../../domain/snack-machine.factory';
import { SnackMachineRepository } from '../../domain/snack-machine.repository';
import { SnackPile } from '../../domain/snack-pile';
import { SnackMachineCreations } from '../ports/snack-machine-creations';
import { CreateSnackMachineCommand } from './create-snack-machine.command';

@CommandHandler(CreateSnackMachineCommand)
export class CreateSnackMachineHandler implements ICommandHandler<CreateSnackMachineCommand, Id> {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly snackMachineFactory: SnackMachineFactory,
    private readonly snackMachineRepository: SnackMachineRepository,
    private readonly snackMachineCreations: SnackMachineCreations,
  ) {}

  execute({ operationId }: CreateSnackMachineCommand) {
    return this.unitOfWork.run(async () => {
      const snackMachine = this.snackMachineFactory.create();
      const snackMachineId = await this.snackMachineCreations.record(operationId, snackMachine.id);
      if (!snackMachineId.equals(snackMachine.id)) {
        return snackMachineId;
      }

      snackMachine.loadSnacks(1, new SnackPile(Snack.Chocolate, 10, new Currency('5.00')));
      snackMachine.loadSnacks(2, new SnackPile(Snack.Soda, 10, new Currency('2.50')));
      snackMachine.loadSnacks(3, new SnackPile(Snack.Gum, 10, new Currency('1.00')));
      snackMachine.loadMoney(new Money(10, 10, 10, 10, 10, 10));
      await this.snackMachineRepository.save(snackMachine);
      return snackMachineId;
    });
  }
}
