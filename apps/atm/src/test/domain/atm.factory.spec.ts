import { Test, TestingModule } from '@nestjs/testing';
import { AggregateType, EventType } from '@vending-machines/events';
import { Money } from '@vending-machines/shared';
import { AtmFactory } from '../../domain/atm.factory';

describe('AtmFactory', () => {
  let factory: AtmFactory;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [AtmFactory],
    }).compile();

    factory = module.get<AtmFactory>(AtmFactory);
  });

  describe('#create', () => {
    it('should raise the events of the new Atm and of its first money', () => {
      const atm = factory.create();

      const aggregate = { aggregateId: atm.id.value, aggregateType: AggregateType.Atm };
      expect(atm.getUncommittedEvents()).toMatchObject([
        { ...aggregate, eventType: EventType.AtmCreated, payload: {} },
        { ...aggregate, eventType: EventType.MoneyLoaded, payload: { loadedMoney: [100, 100, 100, 100, 100, 100] } },
      ]);
    });

    it('should give each Atm an id of its own', () => {
      expect(factory.create().id).not.toEqual(factory.create().id);
    });

    it('should return Atm with 100 of each coin and note', () => {
      const atm = factory.create();

      expect(atm.moneyInside).toEqual(new Money(100, 100, 100, 100, 100, 100));
    });
  });
});
