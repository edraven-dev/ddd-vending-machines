import { Logger } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { LoggerModule } from '@vending-machines/logger';
import { Id } from '@vending-machines/shared';
import { EJSON } from 'bson';
import { randomUUIDv7 } from 'node:crypto';
import { MoneyLoadedEvent, MoneyTakenEvent, SnackBoughtEvent } from '../event-declarations';
import { AggregateType } from '../lib/aggregate-type';
import { AMQP_OPTIONS, resolveAmqpOptions } from '../lib/amqp/amqp.options';
import { AmqpService } from '../lib/amqp/amqp.service';
import { EventSubscriber } from '../lib/amqp/event-subscriber';
import { type DomainEventHandler, OnDomainEvent } from '../lib/application/on-domain-event.decorator';
import { EventType } from '../lib/event-type';
import { InvalidEventError } from '../lib/invalid-event.error';
import { type OutboxMessage, toOutboxMessage, toOutboxRecord } from '../lib/outbox/outbox-message';

@OnDomainEvent(MoneyTakenEvent, 'projection')
class MoneyTakenTestHandler implements DomainEventHandler<MoneyTakenEvent> {
  readonly received: MoneyTakenEvent[] = [];

  handle(event: MoneyTakenEvent): void {
    this.received.push(event);
  }
}

@OnDomainEvent(SnackBoughtEvent, 'projection')
class SnackBoughtTestHandler implements DomainEventHandler<SnackBoughtEvent> {
  readonly received: SnackBoughtEvent[] = [];

  handle(event: SnackBoughtEvent): void {
    this.received.push(event);
  }
}

describe('Event round trip', () => {
  const amqpService = { subscribe: vi.fn<AmqpService['subscribe']>() };
  let handler: MoneyTakenTestHandler;
  let snackBoughtHandler: SnackBoughtTestHandler;

  const subscriptionTo = (eventType: EventType) => {
    const subscription = amqpService.subscribe.mock.calls
      .map(([call]) => call)
      .find(({ routingKey }) => routingKey === `event.${eventType}`);
    assert(subscription, `a handler should be subscribed to ${eventType}`);
    return subscription;
  };

  const deliver = async (content: Buffer | string, eventType = EventType.MoneyTaken): Promise<void> => {
    await subscriptionTo(eventType).handler(Buffer.isBuffer(content) ? content : Buffer.from(content));
  };

  const messageOf = (event: MoneyTakenEvent): OutboxMessage => toOutboxMessage(toOutboxRecord(event));

  const aMoneyTakenEvent = () =>
    new MoneyTakenEvent({
      aggregateId: Id.generate(),
      aggregateType: AggregateType.Atm,
      payload: { takenMoney: [0, 0, 0, 1, 0, 0], fee: '0.01' },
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
      imports: [DiscoveryModule, LoggerModule],
      providers: [
        EventSubscriber,
        MoneyTakenTestHandler,
        SnackBoughtTestHandler,
        { provide: AmqpService, useValue: amqpService },
        { provide: AMQP_OPTIONS, useValue: resolveAmqpOptions({ appName: 'test', url: 'amqp://unused' }) },
      ],
    }).compile();

    handler = module.get(MoneyTakenTestHandler);
    snackBoughtHandler = module.get(SnackBoughtTestHandler);
    await module.get(EventSubscriber).onApplicationBootstrap();
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it('should subscribe the handler to its event type on its own queue', () => {
    expect(subscriptionTo(EventType.MoneyTaken)).toMatchObject({
      queue: 'q.test.atm.money-taken.projection',
      routingKey: 'event.atm.money-taken',
    });
  });

  it('should route a staged event to the queue its handler is bound to', () => {
    expect(messageOf(aMoneyTakenEvent()).routingKey).toBe(subscriptionTo(EventType.MoneyTaken).routingKey);
  });

  it('should hand a staged event to its handler as an instance of the event class', async () => {
    const event = aMoneyTakenEvent();

    await deliver(messageOf(event).content);

    expect(handler.received).toHaveLength(1);
    expect(handler.received[0]).toBeInstanceOf(MoneyTakenEvent);
    expect(handler.received[0]?.timestamp).toBeInstanceOf(Date);
    expect(handler.received[0]).toStrictEqual(event);
  });

  it('should write the timestamp as a relaxed extended JSON date', () => {
    expect(messageOf(aMoneyTakenEvent()).content.toString('utf-8')).toMatch(
      /"timestamp":\{"\$date":"\d{4}-\d{2}-\d{2}T[\d:.]+Z"\}/,
    );
  });

  it('should accept a message written before schema versions, with the numeric date of the previous ejson serializer, as version 1', async () => {
    const legacyMessage = JSON.stringify({
      eventId: randomUUIDv7(),
      eventType: 'atm.money-taken',
      timestamp: { $date: 1794574962551 },
      aggregateId: randomUUIDv7(),
      aggregateType: 'Atm',
      payload: { takenMoney: [0, 0, 0, 1, 0, 0], fee: '0.01' },
    });

    await deliver(legacyMessage);

    expect(handler.received).toHaveLength(1);
    expect(handler.received[0]).toBeInstanceOf(MoneyTakenEvent);
    expect(handler.received[0]?.schemaVersion).toBe(1);
    expect(handler.received[0]?.timestamp).toEqual(new Date(1794574962551));
  });

  it('should refuse an event of another type without handing it over', async () => {
    await expect(deliver(EJSON.stringify(aMoneyLoadedEvent()))).rejects.toThrow(
      new InvalidEventError('Expected a atm.money-taken event, got money.loaded'),
    );
    expect(handler.received).toHaveLength(0);
  });

  it('should refuse an event of another schema version without handing it over', async () => {
    const event = { ...plainCopyOf(aMoneyTakenEvent()), schemaVersion: 2 };

    await expect(deliver(EJSON.stringify(event))).rejects.toThrow(
      new InvalidEventError('atm.money-taken has schema version 2, expected 1'),
    );
    expect(handler.received).toHaveLength(0);
  });

  it('should check the event type before the schema version', async () => {
    const otherEvent = { ...plainCopyOf(aMoneyLoadedEvent()), schemaVersion: 2 };

    await expect(deliver(EJSON.stringify(otherEvent))).rejects.toThrow(
      new InvalidEventError('Expected a atm.money-taken event, got money.loaded'),
    );
    expect(handler.received).toHaveLength(0);
  });

  it('should refuse an event whose payload its schema rejects without handing it over', async () => {
    const event = { ...plainCopyOf(aMoneyTakenEvent()), payload: { takenMoney: [0, 0, 0, 1, 0, 0], fee: 'lots' } };

    await expect(deliver(EJSON.stringify(event))).rejects.toBeInstanceOf(InvalidEventError);
    expect(handler.received).toHaveLength(0);
  });

  it('should refuse a message that is not an event without handing it over', async () => {
    await expect(deliver('not an event')).rejects.toBeInstanceOf(InvalidEventError);
    expect(handler.received).toHaveLength(0);
  });

  it('should hand over only the payload fields its schema knows', async () => {
    const event = {
      ...plainCopyOf(aMoneyTakenEvent()),
      payload: { takenMoney: [0, 0, 0, 1, 0, 0], fee: '0.01', note: 'ignored' },
    };

    await deliver(EJSON.stringify(event));

    expect(handler.received[0]?.payload).toStrictEqual({ takenMoney: [0, 0, 0, 1, 0, 0], fee: '0.01' });
  });

  it.each([
    { name: 'null when it has none', price: {}, snackPrice: null },
    { name: 'the one it has', price: { snackPrice: '2.50' }, snackPrice: '2.50' },
  ])('should hand over a version 1 snack-bought event as version 2, its price being $name', async (testCase) => {
    const snack = { slotPosition: 1, snackPileQuantity: 9, snackId: randomUUIDv7() };
    const event = new SnackBoughtEvent({
      aggregateId: Id.generate(),
      aggregateType: AggregateType.SnackMachine,
      payload: { ...snack, snackPrice: testCase.snackPrice },
    });
    const versionOne = { ...plainCopyOf(event), schemaVersion: 1, payload: { ...snack, ...testCase.price } };

    await deliver(EJSON.stringify(versionOne), EventType.SnackBought);

    expect(snackBoughtHandler.received).toStrictEqual([event]);
    expect(snackBoughtHandler.received[0]?.schemaVersion).toBe(2);
  });

  it('should pass on a failure of the handler', async () => {
    const failure = new Error('database unavailable');
    vi.spyOn(handler, 'handle').mockRejectedValueOnce(failure);

    await expect(deliver(EJSON.stringify(aMoneyTakenEvent()))).rejects.toBe(failure);
  });
});
