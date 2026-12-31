import { Test, TestingModule } from '@nestjs/testing';
import { AggregateType, SnackMachineCreatedEvent } from '@vending-machines/events';
import { Id, Money } from '@vending-machines/shared';
import Currency from 'currency.js';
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
    it('should raise exactly one SnackMachineCreatedEvent for the new SnackMachine', () => {
      const snackMachine = factory.create();

      expect(snackMachine.getUncommittedEvents()).toEqual([expect.any(SnackMachineCreatedEvent)]);
      expect(snackMachine.getUncommittedEvents()).toMatchObject([
        { aggregateId: snackMachine.id.value, aggregateType: AggregateType.SnackMachine, payload: {} },
      ]);
    });

    it('should give each SnackMachine an id of its own', () => {
      const [first, second] = [factory.create(), factory.create()];

      expect(first.id).toBeInstanceOf(Id);
      expect(first.id).not.toEqual(second.id);
    });

    it('should return SnackMachine with proper money inside', () => {
      const snackMachine = factory.create();

      expect(snackMachine.moneyInside).toEqual(Money.None);
    });

    it('should return SnackMachine with proper money in transaction', () => {
      const snackMachine = factory.create();

      expect(snackMachine.moneyInTransaction).toEqual(new Currency(0));
    });
  });
});
