import { Query } from '@nestjs/cqrs';
import type { Id } from '@vending-machines/shared';
import type { SnackMachine } from '../../domain/snack-machine';

export class GetSnackMachineQuery extends Query<SnackMachine> {
  constructor(public readonly id: Id) {
    super();
  }
}
