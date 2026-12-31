import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { type Id, InvalidOperationException } from '@vending-machines/shared';
import { EntityNotFoundException, UnitOfWork } from '@vending-machines/shared/application';
import { HeadOfficeRepository } from '../../domain/head-office.repository';
import { SnackMachineGateway } from '../ports/snack-machine.gateway';
import { AddSnackMachineCommand } from './add-snack-machine.command';

@CommandHandler(AddSnackMachineCommand)
export class AddSnackMachineHandler implements ICommandHandler<AddSnackMachineCommand, Id> {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly headOfficeRepository: HeadOfficeRepository,
    private readonly snackMachineGateway: SnackMachineGateway,
  ) {}

  async execute({ headOfficeId }: AddSnackMachineCommand) {
    await this.unitOfWork.run(async () => (await this.findHeadOffice(headOfficeId)).assertCanAddSnackMachine());
    const snackMachineId = await this.snackMachineGateway.create();
    await this.add(headOfficeId, snackMachineId).catch(async (error: unknown) => {
      // After any other error the head office may have been saved with it
      if (error instanceof EntityNotFoundException || error instanceof InvalidOperationException) {
        await Promise.allSettled([this.snackMachineGateway.delete(snackMachineId)]);
      }
      throw error;
    });
    return snackMachineId;
  }

  private add(headOfficeId: Id, snackMachineId: Id): Promise<void> {
    return this.unitOfWork.run(async () => {
      const headOffice = await this.findHeadOffice(headOfficeId, { lock: true });
      headOffice.addSnackMachine(snackMachineId);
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
