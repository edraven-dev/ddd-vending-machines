import { Command } from '@nestjs/cqrs';
import type { Id, Money } from '@vending-machines/shared';

export class LoadCashToAtmCommand extends Command<Money | null> {
  constructor(
    public readonly id: Id,
    public readonly atmId: Id,
  ) {
    super();
  }
}
