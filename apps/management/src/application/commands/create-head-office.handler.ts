import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { UnitOfWork } from '@vending-machines/shared/application';
import type { HeadOffice } from '../../domain/head-office';
import { HeadOfficeFactory } from '../../domain/head-office.factory';
import { HeadOfficeRepository } from '../../domain/head-office.repository';
import { AtmProtoServiceClient } from '../../infrastructure/grpc/atm-proto-service.client';
import { SnackMachineProtoServiceClient } from '../../infrastructure/grpc/snack-machine-proto-service.client';
import { allSettledOrThrow } from '../all-settled-or-throw';
import { CreateHeadOfficeCommand } from './create-head-office.command';

@CommandHandler(CreateHeadOfficeCommand)
export class CreateHeadOfficeHandler implements ICommandHandler<CreateHeadOfficeCommand, void> {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly headOfficeFactory: HeadOfficeFactory,
    private readonly headOfficeRepository: HeadOfficeRepository,
    private readonly atmProtoServiceClient: AtmProtoServiceClient,
    private readonly snackMachineProtoServiceClient: SnackMachineProtoServiceClient,
  ) {}

  async execute({ id, atmId, snackMachineId }: CreateHeadOfficeCommand) {
    const headOffice = this.headOfficeFactory.create(id, [atmId], [snackMachineId]);
    await this.save(headOffice);

    try {
      await allSettledOrThrow([
        this.atmProtoServiceClient.createAtm(atmId.value),
        this.snackMachineProtoServiceClient.createSnackMachine(snackMachineId.value),
      ]);
    } catch (error) {
      await this.expireAndRethrow(headOffice, error);
    }
  }

  private async expireAndRethrow(headOffice: HeadOffice, error: unknown): Promise<never> {
    headOffice.expire();
    await this.save(headOffice);
    throw error;
  }

  private save(headOffice: HeadOffice): Promise<void> {
    return this.unitOfWork.run(async () => this.headOfficeRepository.save(headOffice));
  }
}
