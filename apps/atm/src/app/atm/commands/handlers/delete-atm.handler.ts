import { MikroORM } from '@mikro-orm/core';
import { CreateRequestContext, Transactional } from '@mikro-orm/decorators/legacy';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { AtmRepository } from '../../atm.repository.interface';
import { DeleteAtmCommand } from '../impl/delete-atm.command';

@CommandHandler(DeleteAtmCommand)
export class DeleteAtmHandler implements ICommandHandler<DeleteAtmCommand, void> {
  constructor(
    private readonly orm: MikroORM, // MikroORM needed for @CreateRequestContext() and @Transactional()
    private readonly atmRepository: AtmRepository,
  ) {}

  @CreateRequestContext()
  @Transactional()
  async execute({ id }: DeleteAtmCommand) {
    const atm = await this.atmRepository.findOne(id, { lock: true });
    if (!atm) {
      return;
    }

    atm.delete();
    await this.atmRepository.delete(atm);
  }
}
