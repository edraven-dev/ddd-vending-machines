import { EntityManager } from '@mikro-orm/postgresql';
import { Injectable, Provider } from '@nestjs/common';
import type { Id } from '@vending-machines/shared';
import { MoneyLoads } from '../../application/ports/money-loads';
import MoneyLoadEntity from './money-load.entity';

@Injectable()
export class MikroOrmMoneyLoads implements MoneyLoads {
  constructor(private readonly em: EntityManager) {}

  async exists(operationId: Id): Promise<boolean> {
    return (await this.em.count(MoneyLoadEntity, { operationId: operationId.value })) > 0;
  }

  async tryRecord(operationId: Id, atmId: Id): Promise<boolean> {
    const { affectedRows } = await this.em
      .createQueryBuilder(MoneyLoadEntity)
      .insert({ operationId: operationId.value, atmId: atmId.value })
      .onConflict('operationId')
      .ignore()
      .execute('run');

    return affectedRows === 1;
  }
}

export const MoneyLoadsProvider: Provider = {
  provide: MoneyLoads,
  useClass: MikroOrmMoneyLoads,
};
