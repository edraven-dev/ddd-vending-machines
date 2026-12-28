import { NotFoundException } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { UnitOfWork } from '@vending-machines/shared/application';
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
      const atm = await this.atmRepository.findOne(id, { lock: true });
      if (!atm) {
        throw new NotFoundException(`Atm with id ${id.value} not found`);
      }

      atm.takeMoney(amount);
      await this.atmRepository.save(atm);
    });
  }
}
