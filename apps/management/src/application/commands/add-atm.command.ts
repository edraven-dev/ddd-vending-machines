import { Command } from '@nestjs/cqrs';
import type { Id } from '@vending-machines/shared';
import type { NewMachine } from '../../domain/head-office';

export class AddAtmCommand extends Command<NewMachine> {
  constructor(public readonly id: Id) {
    super();
  }
}
