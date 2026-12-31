import { Command } from '@nestjs/cqrs';
import type { Id } from '@vending-machines/shared';

export class CreateSnackMachineCommand extends Command<Id> {
  constructor(public readonly operationId: Id) {
    super();
  }
}
