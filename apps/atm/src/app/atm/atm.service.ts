import { MikroORM } from '@mikro-orm/core';
import { CreateRequestContext } from '@mikro-orm/decorators/legacy';
import { Injectable, NotFoundException } from '@nestjs/common';
import { type Id, Money } from '@vending-machines/shared';
import { AtmRepository } from './atm.repository.interface';

@Injectable()
export class AtmService {
  constructor(
    private readonly orm: MikroORM, // MikroORM needed for @CreateRequestContext()
    private readonly atmRepository: AtmRepository,
  ) {}

  @CreateRequestContext()
  async loadMoney(id: Id, money: Money): Promise<void> {
    const atm = await this.atmRepository.findOne(id);
    if (!atm) {
      throw new NotFoundException(`Atm with id ${id.value} not found`);
    }

    atm.loadMoney(money);
    await this.atmRepository.save(atm);
  }
}
