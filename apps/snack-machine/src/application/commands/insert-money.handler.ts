import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { found, UnitOfWork } from '@vending-machines/shared/application';
import { SnackMachineRepository } from '../../domain/snack-machine.repository';
import { InsertMoneyCommand } from './insert-money.command';

@CommandHandler(InsertMoneyCommand)
export class InsertMoneyHandler implements ICommandHandler<InsertMoneyCommand, void> {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly snackMachineRepository: SnackMachineRepository,
  ) {}

  execute({ id, money }: InsertMoneyCommand) {
    return this.unitOfWork.run(async () => {
      const snackMachine = found(await this.snackMachineRepository.findOne(id, { lock: true }), 'Snack machine', id);
      snackMachine.insertMoney(money);
      await this.snackMachineRepository.save(snackMachine);
    });
  }
}
