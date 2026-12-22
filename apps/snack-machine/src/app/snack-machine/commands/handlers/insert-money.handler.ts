import { MikroORM } from '@mikro-orm/core';
import { CreateRequestContext, Transactional } from '@mikro-orm/decorators/legacy';
import { NotFoundException } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { SnackMachineRepository } from '../../snack-machine.repository.interface';
import { InsertMoneyCommand } from '../impl/insert-money.command';

@CommandHandler(InsertMoneyCommand)
export class InsertMoneyHandler implements ICommandHandler<InsertMoneyCommand, void> {
  constructor(
    private readonly orm: MikroORM,
    private readonly snackMachineRepository: SnackMachineRepository,
  ) {}

  @CreateRequestContext()
  @Transactional()
  async execute({ id, money }: InsertMoneyCommand) {
    const snackMachine = await this.snackMachineRepository.findOne(id, { lock: true });
    if (!snackMachine) {
      throw new NotFoundException(`Snack machine with id ${id.value} not found`);
    }

    snackMachine.insertMoney(money);
    await this.snackMachineRepository.save(snackMachine);
  }
}
