import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { type Id, InvalidOperationException } from '@vending-machines/shared';
import { EntityNotFoundException, UnitOfWork } from '@vending-machines/shared/application';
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

  async execute({ headOfficeId }: AddAtmCommand) {
    await this.unitOfWork.run(async () => (await this.findHeadOffice(headOfficeId)).assertCanAddAtm());
    const atmId = await this.atmGateway.create();
    await this.add(headOfficeId, atmId).catch(async (error: unknown) => {
      // After any other error the head office may have been saved with it
      if (error instanceof EntityNotFoundException || error instanceof InvalidOperationException) {
        await Promise.allSettled([this.atmGateway.delete(atmId)]);
      }
      throw error;
    });
    return atmId;
  }

  private add(headOfficeId: Id, atmId: Id): Promise<void> {
    return this.unitOfWork.run(async () => {
      const headOffice = await this.findHeadOffice(headOfficeId, { lock: true });
      headOffice.addAtm(atmId);
      await this.headOfficeRepository.save(headOffice);
    });
  }

  private async findHeadOffice(id: Id, options?: { lock?: boolean }) {
    const headOffice = await this.headOfficeRepository.findOne(id, options);
    if (!headOffice) {
      throw new EntityNotFoundException(`Head office with id ${id.value} not found`);
    }
    return headOffice;
  }
}
