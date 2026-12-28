import { MikroORM } from '@mikro-orm/core';
import { CreateRequestContext, Transactional } from '@mikro-orm/decorators/legacy';
import { NotFoundException } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { AtmRepository } from '../../domain/atm.repository';
import { TakeMoneyCommand } from './take-money.command';

@CommandHandler(TakeMoneyCommand)
export class TakeMoneyHandler implements ICommandHandler<TakeMoneyCommand, void> {
  constructor(
    private readonly orm: MikroORM,
    private readonly atmRepository: AtmRepository,
  ) {}

  @CreateRequestContext()
  @Transactional()
  async execute({ id, amount }: TakeMoneyCommand) {
    const atm = await this.atmRepository.findOne(id, { lock: true });
    if (!atm) {
      throw new NotFoundException(`Atm with id ${id.value} not found`);
    }

    atm.takeMoney(amount);
    await this.atmRepository.save(atm);
  }
}
