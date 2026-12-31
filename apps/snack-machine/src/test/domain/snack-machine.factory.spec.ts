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
      const id = Id.generate();

      const snackMachine = factory.create(id, 2);

      expect(snackMachine.getUncommittedEvents()).toEqual([expect.any(SnackMachineCreatedEvent)]);
      expect(snackMachine.getUncommittedEvents()).toMatchObject([
        { aggregateId: id.value, aggregateType: AggregateType.SnackMachine, payload: {} },
      ]);
    });

    it('should return SnackMachine with proper id and number', () => {
      const id = Id.generate();

      const snackMachine = factory.create(id, 2);

      expect(snackMachine.id).toEqual(id);
      expect(snackMachine.number).toBe(2);
    });

    it('should return SnackMachine with proper money inside', () => {
      const id = Id.generate();

      const snackMachine = factory.create(id, 2);

      expect(snackMachine.moneyInside).toEqual(Money.None);
    });

    it('should return SnackMachine with proper money in transaction', () => {
      const id = Id.generate();

      const snackMachine = factory.create(id, 2);

      expect(snackMachine.moneyInTransaction).toEqual(new Currency(0));
    });
  });
});
