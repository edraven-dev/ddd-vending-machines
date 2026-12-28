import { Query } from '@nestjs/cqrs';
import type { Id } from '@vending-machines/shared';
import type Currency from 'currency.js';

export interface MoneyInMachine {
  moneyInTransaction: Currency;
  moneyInside: Currency;
}

export class GetMoneyInMachineQuery extends Query<MoneyInMachine> {
  constructor(public readonly id: Id) {
    super();
  }
}
