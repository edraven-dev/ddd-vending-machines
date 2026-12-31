import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { type Id, Money } from '@vending-machines/shared';
import { UnitOfWork } from '@vending-machines/shared/application';
import { AtmFactory } from '../../domain/atm.factory';
import { AtmRepository } from '../../domain/atm.repository';
import { AtmCreations } from '../ports/atm-creations';
import { CreateAtmCommand } from './create-atm.command';

@CommandHandler(CreateAtmCommand)
export class CreateAtmHandler implements ICommandHandler<CreateAtmCommand, Id> {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly atmFactory: AtmFactory,
    private readonly atmRepository: AtmRepository,
    private readonly atmCreations: AtmCreations,
  ) {}

  execute({ operationId }: CreateAtmCommand) {
    return this.unitOfWork.run(async () => {
      const atm = this.atmFactory.create();
      const atmId = await this.atmCreations.record(operationId, atm.id);
      if (!atmId.equals(atm.id)) {
        return atmId;
      }

      atm.loadMoney(new Money(100, 100, 100, 100, 100, 100));
      await this.atmRepository.save(atm);
      return atmId;
    });
  }
}
