import { Command } from '@nestjs/cqrs';
import type { Id, Money } from '@vending-machines/shared';

export class UnloadCashFromSnackMachineCommand extends Command<Money | null> {
  constructor(
    public readonly id: Id,
    public readonly snackMachineId: Id,
  ) {
    super();
  }
}
