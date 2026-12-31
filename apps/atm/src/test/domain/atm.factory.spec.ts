import { Test, TestingModule } from '@nestjs/testing';
import { AggregateType, AtmCreatedEvent } from '@vending-machines/events';
import { Id, Money } from '@vending-machines/shared';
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
      const id = Id.generate();

      const atm = factory.create(id, 2);

      const events = atm.getUncommittedEvents();
      expect(events).toEqual([expect.any(AtmCreatedEvent)]);
      expect(events[0]).toMatchObject({ aggregateId: id.value, aggregateType: AggregateType.Atm, payload: {} });
    });

    it('should return Atm with proper id and number', () => {
      const id = Id.generate();

      const atm = factory.create(id, 2);

      expect(atm.id).toEqual(id);
      expect(atm.number).toBe(2);
    });

    it('should return Atm with proper money inside', () => {
      const id = Id.generate();

      const atm = factory.create(id, 2);

      expect(atm.moneyInside).toEqual(Money.None);
    });
  });
});
