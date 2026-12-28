import { Command } from '@nestjs/cqrs';
import type { Id } from '@vending-machines/shared';
import type { HeadOffice } from '../../domain/head-office';

/** Returns the head office: a query after the command could fail and hide a head office that exists. */
export class CreateHeadOfficeCommand extends Command<HeadOffice> {
  constructor(
    public readonly id: Id,
    public readonly atmId: Id,
    public readonly snackMachineId: Id,
  ) {
    super();
  }
}
