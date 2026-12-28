import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { UnitOfWork } from '@vending-machines/shared/application';
import { AtmRepository } from '../../domain/atm.repository';
import { DeleteAtmCommand } from './delete-atm.command';

@CommandHandler(DeleteAtmCommand)
export class DeleteAtmHandler implements ICommandHandler<DeleteAtmCommand, void> {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly atmRepository: AtmRepository,
  ) {}

  execute({ id }: DeleteAtmCommand) {
    return this.unitOfWork.run(async () => {
      const atm = await this.atmRepository.findOne(id, { lock: true });
      if (!atm) {
        return;
      }

      atm.delete();
      await this.atmRepository.delete(atm);
    });
  }
}
