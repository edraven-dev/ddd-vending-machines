import { AggregateType, SnackMachineCreatedEvent } from '@vending-machines/events';
import { Id, Money } from '@vending-machines/shared';
import Currency from 'currency.js';
import { Snack } from './snack';
import { SnackMachine } from './snack-machine';
import { SnackPile } from './snack-pile';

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
    snackMachine.loadSnacks(1, new SnackPile(Snack.Chocolate, 10, new Currency('5.00')));
    snackMachine.loadSnacks(2, new SnackPile(Snack.Soda, 10, new Currency('2.50')));
    snackMachine.loadSnacks(3, new SnackPile(Snack.Gum, 10, new Currency('1.00')));
    snackMachine.loadMoney(new Money(10, 10, 10, 10, 10, 10));
    return snackMachine;
  }
}
