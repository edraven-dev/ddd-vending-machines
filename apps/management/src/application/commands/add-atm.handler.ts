import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import type { Id } from '@vending-machines/shared';
import { EntityNotFoundException, UnitOfWork } from '@vending-machines/shared/application';
import type { HeadOffice } from '../../domain/head-office';
import { HeadOfficeRepository } from '../../domain/head-office.repository';
import { AtmGateway } from '../ports/atm.gateway';
import { AddAtmCommand } from './add-atm.command';

@CommandHandler(AddAtmCommand)
export class AddAtmHandler implements ICommandHandler<AddAtmCommand, Id> {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly headOfficeRepository: HeadOfficeRepository,
    private readonly atmGateway: AtmGateway,
  ) {}

  async execute({ id }: AddAtmCommand) {
    const operationId = await this.change(id, (headOffice) => headOffice.startAddingAtm());
    const atmId = await this.atmGateway.create(operationId);
    await this.change(id, (headOffice) => headOffice.finishAddingAtm(atmId));
    return atmId;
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
