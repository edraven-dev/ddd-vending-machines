import { MikroORM } from '@mikro-orm/core';
import { CreateRequestContext, Transactional } from '@mikro-orm/decorators/legacy';
import { Injectable, NotFoundException } from '@nestjs/common';
import { type Id, Money } from '@vending-machines/shared';
import { AtmRepository } from './atm.repository.interface';
import { MoneyLoads } from './money-loads.interface';

@Injectable()
export class AtmService {
  constructor(
    private readonly orm: MikroORM, // MikroORM needed for @CreateRequestContext() and @Transactional()
    private readonly atmRepository: AtmRepository,
    private readonly moneyLoads: MoneyLoads,
  ) {}

  @CreateRequestContext()
  @Transactional()
  async loadMoney(id: Id, money: Money, operationId: Id): Promise<void> {
    if (await this.moneyLoads.exists(operationId)) {
      return;
    }

    const atm = await this.atmRepository.findOne(id, { lock: true });
    if (!atm) {
      throw new NotFoundException(`Atm with id ${id.value} not found`);
    }

    if (!(await this.moneyLoads.tryRecord(operationId, id))) {
      return;
    }

    atm.loadMoney(money);
    await this.atmRepository.save(atm);
  }
}
