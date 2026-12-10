import { EntityManager } from '@mikro-orm/core';
import { Injectable, Provider } from '@nestjs/common';
import { type Id, Money } from '@vending-machines/shared';
import { MoneyUnloads } from '../../snack-machine/money-unloads.interface';
import MoneyUnloadEntity from './money-unload.entity';

@Injectable()
export class MikroOrmMoneyUnloads implements MoneyUnloads {
  constructor(private readonly em: EntityManager) {}

  async find(operationId: Id): Promise<Money | null> {
    const moneyUnload = await this.em.findOne(MoneyUnloadEntity, { operationId: operationId.value });
    if (!moneyUnload) {
      return null;
    }

    const { oneCentCount, tenCentCount, quarterCount, oneDollarCount, fiveDollarCount, twentyDollarCount } =
      moneyUnload.money;
    return new Money(oneCentCount, tenCentCount, quarterCount, oneDollarCount, fiveDollarCount, twentyDollarCount);
  }

  async record(operationId: Id, snackMachineId: Id, money: Money): Promise<void> {
    const { oneCentCount, tenCentCount, quarterCount, oneDollarCount, fiveDollarCount, twentyDollarCount } = money;
    await this.em.insert(MoneyUnloadEntity, {
      operationId: operationId.value,
      snackMachineId: snackMachineId.value,
      money: { oneCentCount, tenCentCount, quarterCount, oneDollarCount, fiveDollarCount, twentyDollarCount },
    });
  }
}

export const MoneyUnloadsProvider: Provider = {
  provide: MoneyUnloads,
  useClass: MikroOrmMoneyUnloads,
};
