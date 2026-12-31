import { Command } from '@nestjs/cqrs';
import type { Id, Money } from '@vending-machines/shared';

export class BuySnackCommand extends Command<Money> {
  constructor(
    public readonly id: Id,
    public readonly position: number,
  ) {
    super();
  }
}
