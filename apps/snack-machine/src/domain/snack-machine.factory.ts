import { AggregateType, SnackMachineCreatedEvent } from '@vending-machines/events';
import { Id } from '@vending-machines/shared';
import { SnackMachine } from './snack-machine';

export class SnackMachineFactory {
  create(): SnackMachine {
    const snackMachine = new SnackMachine(Id.generate());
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
