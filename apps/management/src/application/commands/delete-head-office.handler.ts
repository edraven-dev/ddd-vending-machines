import { MikroORM } from '@mikro-orm/core';
import { CreateRequestContext } from '@mikro-orm/decorators/legacy';
import { NotFoundException } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { HeadOfficeRepository } from '../../domain/head-office.repository';
import { AtmProtoServiceClient } from '../../infrastructure/grpc/atm-proto-service.client';
import { SnackMachineProtoServiceClient } from '../../infrastructure/grpc/snack-machine-proto-service.client';
import { allSettledOrThrow } from '../all-settled-or-throw';
import { DeleteHeadOfficeCommand } from './delete-head-office.command';

@CommandHandler(DeleteHeadOfficeCommand)
export class DeleteHeadOfficeHandler implements ICommandHandler<DeleteHeadOfficeCommand, void> {
  constructor(
    private readonly orm: MikroORM, // MikroORM needed for @CreateRequestContext()
    private readonly headOfficeRepository: HeadOfficeRepository,
    private readonly atmProtoServiceClient: AtmProtoServiceClient,
    private readonly snackMachineProtoServiceClient: SnackMachineProtoServiceClient,
  ) {}

  @CreateRequestContext()
  async execute({ id }: DeleteHeadOfficeCommand) {
    const headOffice = await this.headOfficeRepository.findOne(id);
    if (!headOffice) {
      throw new NotFoundException(`Head office with id ${id.value} not found`);
    }

    await allSettledOrThrow([
      ...headOffice.atmIds.map((atmId) => this.atmProtoServiceClient.deleteAtm(atmId.value)),
      ...headOffice.snackMachineIds.map((snackMachineId) =>
        this.snackMachineProtoServiceClient.deleteSnackMachine(snackMachineId.value),
      ),
    ]);

    headOffice.delete();
    await this.headOfficeRepository.delete(headOffice);
  }
}
