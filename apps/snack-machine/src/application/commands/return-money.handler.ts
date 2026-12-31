import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import type { Money } from '@vending-machines/shared';
import { EntityNotFoundException, UnitOfWork } from '@vending-machines/shared/application';
import { SnackMachineRepository } from '../../domain/snack-machine.repository';
import { ReturnMoneyCommand } from './return-money.command';

@CommandHandler(ReturnMoneyCommand)
export class ReturnMoneyHandler implements ICommandHandler<ReturnMoneyCommand, Money> {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly snackMachineRepository: SnackMachineRepository,
  ) {}

  execute({ id }: ReturnMoneyCommand) {
    return this.unitOfWork.run(async () => {
      const snackMachine = await this.snackMachineRepository.findOne(id, { lock: true });
      if (!snackMachine) {
        throw new EntityNotFoundException(`Snack machine with id ${id.value} not found`);
      }

      const moneyReturned = snackMachine.returnMoney();
      await this.snackMachineRepository.save(snackMachine);
      return moneyReturned;
    });
  }
}
