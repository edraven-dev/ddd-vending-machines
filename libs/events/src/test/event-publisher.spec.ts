import { CqrsModule, type IEvent, EventPublisher as NestEventPublisher } from '@nestjs/cqrs';
import { Test } from '@nestjs/testing';
import { AggregateRoot, Id } from '@vending-machines/shared';
import { EJSON } from 'bson';
import { BalanceChangedEvent } from '../event-declarations';
import { AggregateType } from '../lib/aggregate-type';
import { AmqpService } from '../lib/amqp/amqp.service';
import { EventPublisher } from '../lib/event-publisher';

class TestAggregate extends AggregateRoot {}

describe('EventPublisher', () => {
  const amqpService = { publish: vi.fn<AmqpService['publish']>() };
  let publisher: EventPublisher<IEvent>;
  let nestEventPublisher: NestEventPublisher;

  const anEvent = () =>
    new BalanceChangedEvent({
      aggregateId: Id.generate(),
      aggregateType: AggregateType.Atm,
      payload: { delta: '0.01' },
    });

  const publishedContent = (call = 0): string => {
    const content = amqpService.publish.mock.calls[call]?.[1];
    if (content === undefined) {
      throw new Error('Nothing was published');
    }
    return content.toString('utf-8');
  };

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      imports: [CqrsModule],
      providers: [EventPublisher, { provide: AmqpService, useValue: amqpService }],
    }).compile();

    publisher = module.get(EventPublisher);
    nestEventPublisher = module.get(NestEventPublisher);
  });

  afterEach(() => {
    vi.useRealTimers();
    amqpService.publish.mockReset();
  });

  describe('#publish', () => {
    it('should publish a domain event to its routing key with its id, type and time in whole seconds', async () => {
      vi.useFakeTimers({ now: new Date('2026-12-08T10:00:00.789Z') });
      const event = anEvent();

      await publisher.publish(event);

      expect(amqpService.publish).toHaveBeenCalledWith('event.atm.balance-changed', expect.any(Buffer), {
        messageId: event.eventId,
        type: 'atm.balance-changed',
        timestamp: Date.parse('2026-12-08T10:00:00Z') / 1_000,
      });
      expect(EJSON.parse(publishedContent())).toEqual(event);
    });

    it('should refuse to publish an event that is not a domain event', async () => {
      await expect(publisher.publish({ type: 'PlainEvent' })).rejects.toThrow('Object is not a domain event');
      expect(amqpService.publish).not.toHaveBeenCalled();
    });
  });

  describe('#publishAll', () => {
    it('should publish every event in order, even after the aggregate empties its events array', async () => {
      const first = anEvent();
      const second = anEvent();
      const events = [first, second];

      const publishing = publisher.publishAll(events);
      events.length = 0;
      await publishing;

      expect(amqpService.publish).toHaveBeenCalledTimes(2);
      expect(publishedContent(0)).toContain(first.eventId);
      expect(publishedContent(1)).toContain(second.eventId);
    });

    it('should publish one event at a time and stop at the first failure', async () => {
      amqpService.publish.mockRejectedValueOnce(new Error('Broker unavailable'));

      await expect(publisher.publishAll([anEvent(), anEvent()])).rejects.toThrow('Broker unavailable');
      expect(amqpService.publish).toHaveBeenCalledOnce();
    });
  });

  it("should make an aggregate's commit wait until all of its events are published", async () => {
    let releaseFirst: () => void = () => undefined;
    amqpService.publish.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          releaseFirst = resolve;
        }),
    );
    const aggregate = nestEventPublisher.mergeObjectContext(new TestAggregate(Id.generate()));
    aggregate.apply(anEvent());
    aggregate.apply(anEvent());

    let committed = false;
    const committing = aggregate.commit().then(() => {
      committed = true;
    });
    await new Promise((resolve) => setImmediate(resolve));

    expect(committed).toBe(false);
    expect(amqpService.publish).toHaveBeenCalledOnce();

    releaseFirst();
    await committing;

    expect(committed).toBe(true);
    expect(amqpService.publish).toHaveBeenCalledTimes(2);
  });
});
