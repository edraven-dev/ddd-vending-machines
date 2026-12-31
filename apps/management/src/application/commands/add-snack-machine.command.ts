import { Command } from '@nestjs/cqrs';
import type { Id } from '@vending-machines/shared';

export class AddSnackMachineCommand extends Command<Id> {
  constructor(public readonly id: Id) {
    super();
  }
}
