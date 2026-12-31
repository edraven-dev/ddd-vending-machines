import { Test, TestingModule } from '@nestjs/testing';
import { AggregateType, AtmCreatedEvent } from '@vending-machines/events';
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
    it('should return Atm holding exactly one AtmCreatedEvent for its id', () => {
      const atm = factory.create();

      const events = atm.getUncommittedEvents();
      expect(events).toEqual([expect.any(AtmCreatedEvent)]);
      expect(events[0]).toMatchObject({ aggregateId: atm.id.value, aggregateType: AggregateType.Atm, payload: {} });
    });

    it('should give each Atm an id of its own', () => {
      expect(factory.create().id).not.toEqual(factory.create().id);
    });

    it('should return Atm with proper money inside', () => {
      const atm = factory.create();

      expect(atm.moneyInside).toEqual(Money.None);
    });
  });
});
