import { Command } from '@nestjs/cqrs';
import type { Id, Money } from '@vending-machines/shared';

export class ReturnMoneyCommand extends Command<Money> {
  constructor(public readonly id: Id) {
    super();
  }
}
