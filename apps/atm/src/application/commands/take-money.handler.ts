import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { found, UnitOfWork } from '@vending-machines/shared/application';
import { AtmRepository } from '../../domain/atm.repository';
import { TakeMoneyCommand } from './take-money.command';

@CommandHandler(TakeMoneyCommand)
export class TakeMoneyHandler implements ICommandHandler<TakeMoneyCommand, void> {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly atmRepository: AtmRepository,
  ) {}

  execute({ id, amount }: TakeMoneyCommand) {
    return this.unitOfWork.run(async () => {
      const atm = found(await this.atmRepository.findOne(id, { lock: true }), 'Atm', id);
      atm.takeMoney(amount);
      await this.atmRepository.save(atm);
    });
  }
}
