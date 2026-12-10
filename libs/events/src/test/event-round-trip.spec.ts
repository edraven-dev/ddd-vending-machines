import { Logger } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Id } from '@vending-machines/shared';
import { EJSON } from 'bson';
import { randomUUIDv7 } from 'node:crypto';
import { BalanceChangedEvent, MoneyLoadedEvent } from '../event-declarations';
import { AggregateType } from '../lib/aggregate-type';
import { AMQP_OPTIONS, resolveAmqpOptions } from '../lib/amqp/amqp.options';
import { AmqpService } from '../lib/amqp/amqp.service';
import { EventSubscriber } from '../lib/event-subscriber';
import { InvalidEventError } from '../lib/invalid-event.error';
import { type DomainEventHandler, OnDomainEvent } from '../lib/on-domain-event.decorator';
import { type OutboxMessage, toOutboxMessage, toOutboxRecord } from '../lib/outbox/outbox-message';

@OnDomainEvent(BalanceChangedEvent, 'projection')
class BalanceChangedTestHandler implements DomainEventHandler<BalanceChangedEvent> {
  readonly received: BalanceChangedEvent[] = [];

  handle(event: BalanceChangedEvent): void {
    this.received.push(event);
  }
}

describe('Event round trip', () => {
  const amqpService = { subscribe: vi.fn<AmqpService['subscribe']>() };
  let handler: BalanceChangedTestHandler;
  let deliver: (content: Buffer | string) => Promise<void>;

  const messageOf = (event: BalanceChangedEvent): OutboxMessage => toOutboxMessage(toOutboxRecord(event));

  const aBalanceChangedEvent = () =>
    new BalanceChangedEvent({
      aggregateId: Id.generate(),
      aggregateType: AggregateType.Atm,
      payload: { delta: '0.01' },
    });

  const aMoneyLoadedEvent = () =>
    new MoneyLoadedEvent({
      aggregateId: Id.generate(),
      aggregateType: AggregateType.Atm,
      payload: { loadedMoney: [1, 0, 0, 0, 0, 0] },
    });

  const plainCopyOf = (event: object): Record<string, unknown> => EJSON.parse(EJSON.stringify(event));

  beforeEach(async () => {
    vi.spyOn(Logger, 'log').mockImplementation(() => undefined);
    const module = await Test.createTestingModule({
      imports: [DiscoveryModule],
      providers: [
        EventSubscriber,
        BalanceChangedTestHandler,
        { provide: AmqpService, useValue: amqpService },
        { provide: AMQP_OPTIONS, useValue: resolveAmqpOptions({ appName: 'test', url: 'amqp://unused' }) },
      ],
    }).compile();

    handler = module.get(BalanceChangedTestHandler);
    await module.get(EventSubscriber).onApplicationBootstrap();
    const subscription = amqpService.subscribe.mock.lastCall?.[0];
    if (!subscription) {
      throw new Error('EventSubscriber did not subscribe');
    }
    deliver = async (content) => {
      await subscription.handler(Buffer.isBuffer(content) ? content : Buffer.from(content));
    };
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it('should subscribe the handler to its event type on its own queue', () => {
    expect(amqpService.subscribe.mock.lastCall?.[0]).toMatchObject({
      queue: 'q.test.atm.balance-changed.projection',
      routingKey: 'event.atm.balance-changed',
    });
  });

  it('should route a staged event to the queue its handler is bound to', () => {
    expect(messageOf(aBalanceChangedEvent()).routingKey).toBe(amqpService.subscribe.mock.lastCall?.[0].routingKey);
  });

  it('should hand a staged event to its handler as an instance of the event class', async () => {
    const event = aBalanceChangedEvent();

    await deliver(messageOf(event).content);

    expect(handler.received).toHaveLength(1);
    expect(handler.received[0]).toBeInstanceOf(BalanceChangedEvent);
    expect(handler.received[0]?.timestamp).toBeInstanceOf(Date);
    expect(handler.received[0]).toStrictEqual(event);
  });

  it('should write the timestamp as a relaxed extended JSON date', () => {
    expect(messageOf(aBalanceChangedEvent()).content.toString('utf-8')).toMatch(
      /"timestamp":\{"\$date":"\d{4}-\d{2}-\d{2}T[\d:.]+Z"\}/,
    );
  });

  it('should accept a message written before schema versions, with the numeric date of the previous ejson serializer, as version 1', async () => {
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
    expect(handler.received[0]).toBeInstanceOf(BalanceChangedEvent);
    expect(handler.received[0]?.schemaVersion).toBe(1);
    expect(handler.received[0]?.timestamp).toEqual(new Date(1794574962551));
  });

  it('should refuse an event of another type without handing it over', async () => {
    await expect(deliver(EJSON.stringify(aMoneyLoadedEvent()))).rejects.toThrow(
      new InvalidEventError('Expected a atm.balance-changed event, got money.loaded'),
    );
    expect(handler.received).toHaveLength(0);
  });

  it('should refuse an event of another schema version without handing it over', async () => {
    const event = { ...plainCopyOf(aBalanceChangedEvent()), schemaVersion: 2 };

    await expect(deliver(EJSON.stringify(event))).rejects.toThrow(
      new InvalidEventError('atm.balance-changed has schema version 2, expected 1'),
    );
    expect(handler.received).toHaveLength(0);
  });

  it('should check the event type before the schema version', async () => {
    const otherEvent = { ...plainCopyOf(aMoneyLoadedEvent()), schemaVersion: 2 };

    await expect(deliver(EJSON.stringify(otherEvent))).rejects.toThrow(
      new InvalidEventError('Expected a atm.balance-changed event, got money.loaded'),
    );
    expect(handler.received).toHaveLength(0);
  });

  it('should refuse an event whose payload its schema rejects without handing it over', async () => {
    const event = { ...plainCopyOf(aBalanceChangedEvent()), payload: { delta: 'lots' } };

    await expect(deliver(EJSON.stringify(event))).rejects.toBeInstanceOf(InvalidEventError);
    expect(handler.received).toHaveLength(0);
  });

  it('should refuse a message that is not an event without handing it over', async () => {
    await expect(deliver('not an event')).rejects.toBeInstanceOf(InvalidEventError);
    expect(handler.received).toHaveLength(0);
  });

  it('should hand over only the payload fields its schema knows', async () => {
    const event = { ...plainCopyOf(aBalanceChangedEvent()), payload: { delta: '0.01', note: 'ignored' } };

    await deliver(EJSON.stringify(event));

    expect(handler.received[0]?.payload).toStrictEqual({ delta: '0.01' });
  });

  it('should pass on a failure of the handler', async () => {
    const failure = new Error('database unavailable');
    vi.spyOn(handler, 'handle').mockRejectedValueOnce(failure);

    await expect(deliver(EJSON.stringify(aBalanceChangedEvent()))).rejects.toBe(failure);
  });
});
