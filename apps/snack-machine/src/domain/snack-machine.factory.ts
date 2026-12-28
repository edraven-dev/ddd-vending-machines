import { Injectable } from '@nestjs/common';
import { AggregateType, SnackMachineCreatedEvent } from '@vending-machines/events';
import type { Id } from '@vending-machines/shared';
import { SnackMachine } from './snack-machine';

@Injectable()
export class SnackMachineFactory {
  create(id: Id): SnackMachine {
    const snackMachine = new SnackMachine(id);
    snackMachine.apply(
      new SnackMachineCreatedEvent({
        aggregateId: snackMachine.id,
        aggregateType: AggregateType.SnackMachine,
        payload: {},
      }),
    );
    return snackMachine;
  }
}
