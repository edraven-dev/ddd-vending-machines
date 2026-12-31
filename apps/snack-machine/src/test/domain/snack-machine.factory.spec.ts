import { Test, TestingModule } from '@nestjs/testing';
import { AggregateType, EventType } from '@vending-machines/events';
import { Money } from '@vending-machines/shared';
import Currency from 'currency.js';
import { Snack } from '../../domain/snack';
import { SnackMachineFactory } from '../../domain/snack-machine.factory';

describe('SnackMachineFactory', () => {
  let factory: SnackMachineFactory;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [SnackMachineFactory],
    }).compile();

    factory = module.get<SnackMachineFactory>(SnackMachineFactory);
  });

  describe('#create', () => {
    it('should raise the events of the new SnackMachine and of its first stock', () => {
      const snackMachine = factory.create();

      const aggregate = { aggregateId: snackMachine.id.value, aggregateType: AggregateType.SnackMachine };
      expect(snackMachine.getUncommittedEvents()).toMatchObject([
        { ...aggregate, eventType: EventType.SnackMachineCreated, payload: {} },
        { ...aggregate, eventType: EventType.SnacksLoaded, payload: { slotPosition: 1 } },
        { ...aggregate, eventType: EventType.SnacksLoaded, payload: { slotPosition: 2 } },
        { ...aggregate, eventType: EventType.SnacksLoaded, payload: { slotPosition: 3 } },
        { ...aggregate, eventType: EventType.MoneyLoaded, payload: { loadedMoney: [10, 10, 10, 10, 10, 10] } },
      ]);
    });

    it('should return SnackMachine with 10 of each snack', () => {
      const { slots } = factory.create();

      expect(slots.map(({ snackPile: { snack, quantity, price } }) => [snack, quantity, price.value])).toEqual([
        [Snack.Chocolate, 10, 5],
        [Snack.Soda, 10, 2.5],
        [Snack.Gum, 10, 1],
      ]);
    });

    it('should give each SnackMachine an id of its own', () => {
      expect(factory.create().id).not.toEqual(factory.create().id);
    });

    it('should return SnackMachine with 10 of each coin and note', () => {
      const snackMachine = factory.create();

      expect(snackMachine.moneyInside).toEqual(new Money(10, 10, 10, 10, 10, 10));
    });

    it('should return SnackMachine with proper money in transaction', () => {
      const snackMachine = factory.create();

      expect(snackMachine.moneyInTransaction).toEqual(new Currency(0));
    });
  });
});
