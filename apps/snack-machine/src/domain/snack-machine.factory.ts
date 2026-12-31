import { AggregateType, SnackMachineCreatedEvent } from '@vending-machines/events';
import type { Id } from '@vending-machines/shared';
import { SnackMachine } from './snack-machine';

export class SnackMachineFactory {
  create(id: Id, number: number): SnackMachine {
    const snackMachine = new SnackMachine(id, number);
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
