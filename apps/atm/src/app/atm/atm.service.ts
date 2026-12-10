import { MikroORM } from '@mikro-orm/core';
import { CreateRequestContext, Transactional } from '@mikro-orm/decorators/legacy';
import { Injectable, NotFoundException } from '@nestjs/common';
import { type Id, Money } from '@vending-machines/shared';
import { AtmRepository } from './atm.repository.interface';

@Injectable()
export class AtmService {
  constructor(
    private readonly orm: MikroORM, // MikroORM needed for @CreateRequestContext() and @Transactional()
    private readonly atmRepository: AtmRepository,
  ) {}

  @CreateRequestContext()
  @Transactional()
  async loadMoney(id: Id, money: Money): Promise<void> {
    const atm = await this.atmRepository.findOne(id, { lock: true });
    if (!atm) {
      throw new NotFoundException(`Atm with id ${id.value} not found`);
    }

    atm.loadMoney(money);
    await this.atmRepository.save(atm);
  }
}
