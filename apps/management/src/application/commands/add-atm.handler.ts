import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import type { Id } from '@vending-machines/shared';
import { EntityNotFoundException, UnitOfWork } from '@vending-machines/shared/application';
import type { HeadOffice, NewMachine } from '../../domain/head-office';
import { HeadOfficeRepository } from '../../domain/head-office.repository';
import { AtmGateway } from '../ports/atm.gateway';
import { AddAtmCommand } from './add-atm.command';

@CommandHandler(AddAtmCommand)
export class AddAtmHandler implements ICommandHandler<AddAtmCommand, NewMachine> {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly headOfficeRepository: HeadOfficeRepository,
    private readonly atmGateway: AtmGateway,
  ) {}

  // The head office stores the id first. If a later step fails, the next command goes on with the same ATM
  async execute({ id }: AddAtmCommand) {
    const atm = await this.change(id, (headOffice) => headOffice.startAddingAtm());
    await this.atmGateway.create(atm.id, atm.number);
    await this.change(id, (headOffice) => headOffice.finishAddingAtm(atm.id));
    return atm;
  }

  private change<T>(id: Id, change: (headOffice: HeadOffice) => T): Promise<T> {
    return this.unitOfWork.run(async () => {
      const headOffice = await this.headOfficeRepository.findOne(id, { lock: true });
      if (!headOffice) {
        throw new EntityNotFoundException(`Head office with id ${id.value} not found`);
      }

      const result = change(headOffice);
      await this.headOfficeRepository.save(headOffice);
      return result;
    });
  }
}
