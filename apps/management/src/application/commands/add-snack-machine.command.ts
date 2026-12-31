import { Command } from '@nestjs/cqrs';
import type { Id } from '@vending-machines/shared';
import type { NewMachine } from '../../domain/head-office';

export class AddSnackMachineCommand extends Command<NewMachine> {
  constructor(public readonly id: Id) {
    super();
  }
}
