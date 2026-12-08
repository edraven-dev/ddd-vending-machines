import { Type } from '@nestjs/common';
import { CqrsModule, EventsHandler, IEvent, IEventHandler } from '@nestjs/cqrs';
import { Test } from '@nestjs/testing';
import { Id } from '@vending-machines/shared';
import { EJSON } from 'bson';
import { randomUUIDv7 } from 'node:crypto';
import { BalanceChangedEvent, MoneyLoadedEvent } from '../event-declarations';
import { AggregateType } from '../lib/aggregate-type';
import { AMQP_OPTIONS, resolveAmqpOptions } from '../lib/amqp/amqp.options';
import { AmqpService } from '../lib/amqp/amqp.service';
import { EventPublisher } from '../lib/event-publisher';
import { EventSubscriber } from '../lib/event-subscriber';
import { InvalidEventError } from '../lib/invalid-event.error';
import { ExplorerService } from '../lib/services/explorer.service';

class RecordingTestHandler<TEvent extends IEvent> implements IEventHandler<TEvent> {
  readonly received: TEvent[] = [];

  handle(event: TEvent): void {
    this.received.push(event);
  }
}

@EventsHandler(BalanceChangedEvent)
class BalanceChangedTestHandler extends RecordingTestHandler<BalanceChangedEvent> {
  static readonly subscriptionName = 'projection';
}

@EventsHandler(BalanceChangedEvent)
class AnotherBalanceChangedTestHandler extends BalanceChangedTestHandler {}

@EventsHandler(BalanceChangedEvent)
class AuditBalanceChangedTestHandler extends RecordingTestHandler<BalanceChangedEvent> {
  static readonly subscriptionName = 'audit';
}

@EventsHandler(BalanceChangedEvent)
class UnnamedBalanceChangedTestHandler extends RecordingTestHandler<BalanceChangedEvent> {}

@EventsHandler(BalanceChangedEvent)
class BadlyNamedBalanceChangedTestHandler extends RecordingTestHandler<BalanceChangedEvent> {
  static readonly subscriptionName = 'Audit.Log';
}

@EventsHandler(BalanceChangedEvent, MoneyLoadedEvent)
class MultiEventTestHandler extends RecordingTestHandler<BalanceChangedEvent | MoneyLoadedEvent> {
  static readonly subscriptionName = 'multi';
}

describe('Event round trip', () => {
  const amqpService = {
    publish: vi.fn<AmqpService['publish']>(),
    subscribe: vi.fn<AmqpService['subscribe']>(),
  };
  const amqpOptions = {
    provide: AMQP_OPTIONS,
    useValue: resolveAmqpOptions({ appName: 'test', url: 'amqp://unused' }),
  };
  let publisher: EventPublisher<IEvent>;
  let handler: BalanceChangedTestHandler;

  const publishedContent = (): Buffer => {
    const content = amqpService.publish.mock.lastCall?.[1];
    if (content === undefined) {
      throw new Error('Nothing was published');
    }
    return content;
  };

  const bootstrapWith = async (...handlers: Type[]) => {
    const module = await Test.createTestingModule({
      imports: [CqrsModule],
      providers: [
        EventSubscriber,
        ExplorerService,
        ...handlers,
        { provide: AmqpService, useValue: amqpService },
        amqpOptions,
      ],
    }).compile();
    amqpService.subscribe.mockClear();
    await module.get(EventSubscriber).onApplicationBootstrap();
    return module;
  };

  const subscriptions = () => amqpService.subscribe.mock.calls.map(([{ routingKey, queue }]) => [routingKey, queue]);

  const deliverTo = async (queue: string, content: Buffer | string) => {
    const subscription = amqpService.subscribe.mock.calls.find(([candidate]) => candidate.queue === queue)?.[0];
    if (!subscription) {
      throw new Error(`Nothing subscribed to ${queue}`);
    }
    await subscription.handler(Buffer.isBuffer(content) ? content : Buffer.from(content));
  };

  const deliver = (content: Buffer | string) => deliverTo('q.test.atm.balance-changed.projection', content);

  const aBalanceChangedEvent = () =>
    new BalanceChangedEvent({
      aggregateId: Id.generate(),
      aggregateType: AggregateType.Atm,
      payload: { delta: '0.01' },
    });

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      imports: [CqrsModule],
      providers: [
        EventPublisher,
        EventSubscriber,
        ExplorerService,
        BalanceChangedTestHandler,
        { provide: AmqpService, useValue: amqpService },
        amqpOptions,
      ],
    }).compile();

    publisher = module.get(EventPublisher);
    handler = module.get(BalanceChangedTestHandler);
    await module.get(EventSubscriber).onApplicationBootstrap();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('should subscribe to its event type on a queue named after the app, the event type and the subscription name', () => {
    expect(subscriptions()).toStrictEqual([['event.atm.balance-changed', 'q.test.atm.balance-changed.projection']]);
  });

  it('should publish with the event type as routing key', async () => {
    await publisher.publish(aBalanceChangedEvent());

    expect(amqpService.publish.mock.lastCall?.[0]).toBe('event.atm.balance-changed');
  });

  it('should give each handler of one event type its own queue', async () => {
    const module = await bootstrapWith(BalanceChangedTestHandler, AuditBalanceChangedTestHandler);
    const event = aBalanceChangedEvent();

    await deliverTo('q.test.atm.balance-changed.audit', EJSON.stringify(event));

    expect(subscriptions()).toStrictEqual([
      ['event.atm.balance-changed', 'q.test.atm.balance-changed.projection'],
      ['event.atm.balance-changed', 'q.test.atm.balance-changed.audit'],
    ]);
    expect(module.get(AuditBalanceChangedTestHandler).received).toStrictEqual([event]);
    expect(module.get(BalanceChangedTestHandler).received).toHaveLength(0);
  });

  it('should subscribe one queue after another and fail when a subscription fails', async () => {
    const refusal = new Error('PRECONDITION_FAILED');
    amqpService.subscribe.mockRejectedValueOnce(refusal);

    await expect(bootstrapWith(BalanceChangedTestHandler, AuditBalanceChangedTestHandler)).rejects.toBe(refusal);

    expect(subscriptions()).toStrictEqual([['event.atm.balance-changed', 'q.test.atm.balance-changed.projection']]);
  });

  it('should refuse two handlers of one event type with the same subscription name', async () => {
    await expect(bootstrapWith(BalanceChangedTestHandler, AnotherBalanceChangedTestHandler)).rejects.toThrow(
      'test has more than one handler for atm.balance-changed with subscriptionName "projection" ' +
        '(BalanceChangedTestHandler, AnotherBalanceChangedTestHandler)',
    );
  });

  it('should refuse a handler without a subscription name', async () => {
    await expect(bootstrapWith(UnnamedBalanceChangedTestHandler)).rejects.toThrow(
      'UnnamedBalanceChangedTestHandler must declare a static kebab-case subscriptionName, got undefined',
    );
  });

  it('should refuse a subscription name that is not kebab-case', async () => {
    await expect(bootstrapWith(BadlyNamedBalanceChangedTestHandler)).rejects.toThrow(
      'BadlyNamedBalanceChangedTestHandler must declare a static kebab-case subscriptionName, got "Audit.Log"',
    );
  });

  it('should subscribe a handler of several event types to each of them', async () => {
    const module = await bootstrapWith(MultiEventTestHandler);
    const event = new MoneyLoadedEvent({
      aggregateId: Id.generate(),
      aggregateType: AggregateType.Atm,
      payload: { loadedMoney: [1, 0, 0, 0, 0, 0] },
    });

    await deliverTo('q.test.money.loaded.multi', EJSON.stringify(event));

    expect(subscriptions()).toStrictEqual([
      ['event.atm.balance-changed', 'q.test.atm.balance-changed.multi'],
      ['event.money.loaded', 'q.test.money.loaded.multi'],
    ]);
    expect(module.get(MultiEventTestHandler).received).toStrictEqual([event]);
  });

  it('should hand a published event to its handler as an instance of the event class', async () => {
    const event = aBalanceChangedEvent();

    await publisher.publish(event);
    await deliver(publishedContent());

    expect(handler.received).toHaveLength(1);
    expect(handler.received[0]).toBeInstanceOf(BalanceChangedEvent);
    expect(handler.received[0]?.timestamp).toBeInstanceOf(Date);
    expect(handler.received[0]).toStrictEqual(event);
  });

  it('should write the timestamp as a relaxed extended JSON date', async () => {
    await publisher.publish(aBalanceChangedEvent());

    expect(publishedContent().toString('utf-8')).toMatch(/"timestamp":\{"\$date":"\d{4}-\d{2}-\d{2}T[\d:.]+Z"\}/);
  });

  it('should accept the numeric date format written by the previous ejson serializer', async () => {
    const legacyMessage = JSON.stringify({
      eventId: randomUUIDv7(),
      eventType: 'atm.balance-changed',
      timestamp: { $date: 1794574962551 },
      aggregateId: randomUUIDv7(),
      aggregateType: 'Atm',
      payload: { delta: '0.01' },
    });

    await deliver(legacyMessage);

    expect(handler.received).toHaveLength(1);
    expect(handler.received[0]?.timestamp).toEqual(new Date(1794574962551));
  });

  it('should refuse an event of another type without handing it over', async () => {
    const otherEvent = new MoneyLoadedEvent({
      aggregateId: Id.generate(),
      aggregateType: AggregateType.Atm,
      payload: { loadedMoney: [1, 0, 0, 0, 0, 0] },
    });

    await expect(deliver(EJSON.stringify(otherEvent))).rejects.toThrow(
      new InvalidEventError('Expected a atm.balance-changed event, got money.loaded'),
    );
    expect(handler.received).toHaveLength(0);
  });

  it('should refuse an event whose payload its schema rejects without handing it over', async () => {
    const event = { ...EJSON.parse(EJSON.stringify(aBalanceChangedEvent())), payload: { delta: 'lots' } };

    await expect(deliver(EJSON.stringify(event))).rejects.toBeInstanceOf(InvalidEventError);
    expect(handler.received).toHaveLength(0);
  });

  it('should refuse a message that is not an event without handing it over', async () => {
    await expect(deliver('not an event')).rejects.toBeInstanceOf(InvalidEventError);
    expect(handler.received).toHaveLength(0);
  });

  it('should hand over only the payload fields its schema knows', async () => {
    const event = aBalanceChangedEvent();
    const withExtraField = { ...EJSON.parse(EJSON.stringify(event)), payload: { delta: '0.01', note: 'ignored' } };

    await deliver(EJSON.stringify(withExtraField));

    expect(handler.received[0]?.payload).toStrictEqual({ delta: '0.01' });
  });
});
