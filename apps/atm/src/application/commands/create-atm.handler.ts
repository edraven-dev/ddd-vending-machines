import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { Money } from '@vending-machines/shared';
import { UnitOfWork } from '@vending-machines/shared/application';
import { AtmFactory } from '../../domain/atm.factory';
import { AtmRepository } from '../../domain/atm.repository';
import { CreateAtmCommand } from './create-atm.command';

@CommandHandler(CreateAtmCommand)
export class CreateAtmHandler implements ICommandHandler<CreateAtmCommand, void> {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly atmFactory: AtmFactory,
    private readonly atmRepository: AtmRepository,
  ) {}

  execute({ id, number }: CreateAtmCommand) {
    return this.unitOfWork.run(async () => {
      const atm = this.atmFactory.create(id, number);
      atm.loadMoney(new Money(100, 100, 100, 100, 100, 100));
      await this.atmRepository.add(atm);
    });
  }
}
