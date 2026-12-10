import { MikroORM } from '@mikro-orm/core';
import { CreateRequestContext, Transactional } from '@mikro-orm/decorators/legacy';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { SnackMachineRepository } from '../../snack-machine.repository.interface';
import { DeleteSnackMachineCommand } from '../impl/delete-snack-machine.command';

@CommandHandler(DeleteSnackMachineCommand)
export class DeleteSnackMachineHandler implements ICommandHandler<DeleteSnackMachineCommand, void> {
  constructor(
    private readonly orm: MikroORM, // MikroORM needed for @CreateRequestContext() and @Transactional()
    private readonly snackMachineRepository: SnackMachineRepository,
  ) {}

  @CreateRequestContext()
  @Transactional()
  async execute({ id }: DeleteSnackMachineCommand) {
    const snackMachine = await this.snackMachineRepository.findOne(id, { lock: true });
    if (!snackMachine) {
      return;
    }

    snackMachine.delete();
    await this.snackMachineRepository.delete(snackMachine);
  }
}
