import { Command } from '@nestjs/cqrs';
import type { Id } from '@vending-machines/shared';

export class CreateAtmCommand extends Command<Id> {
  constructor(public readonly operationId: Id) {
    super();
  }
}
