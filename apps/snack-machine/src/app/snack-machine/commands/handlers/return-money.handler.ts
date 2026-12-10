import { MikroORM } from '@mikro-orm/core';
import { CreateRequestContext, Transactional } from '@mikro-orm/decorators/legacy';
import { NotFoundException } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { SnackMachineRepository } from '../../snack-machine.repository.interface';
import { ReturnMoneyCommand } from '../impl/return-money.command';

@CommandHandler(ReturnMoneyCommand)
export class ReturnMoneyHandler implements ICommandHandler<ReturnMoneyCommand, void> {
  constructor(
    private readonly orm: MikroORM,
    private readonly snackMachineRepository: SnackMachineRepository,
  ) {}

  @CreateRequestContext()
  @Transactional()
  async execute({ id }: ReturnMoneyCommand) {
    const snackMachine = await this.snackMachineRepository.findOne(id, { lock: true });
    if (!snackMachine) {
      throw new NotFoundException(`Snack machine with id ${id.value} not found`);
    }

    snackMachine.returnMoney();
    await this.snackMachineRepository.save(snackMachine);
  }
}
