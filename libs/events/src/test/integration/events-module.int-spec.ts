import { Injectable, type OnApplicationShutdown, type Provider } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { LoggerModule } from '@vending-machines/logger';
import { Id } from '@vending-machines/shared';
import { EJSON } from 'bson';
import { MoneyLoadedEvent, MoneyTakenEvent, SnackBoughtEvent } from '../../event-declarations';
import { AggregateType } from '../../lib/aggregate-type';
import { AmqpService } from '../../lib/amqp/amqp.service';
import { deadLetterQueueOf } from '../../lib/amqp/amqp.topology';
import { deferred } from '../../lib/amqp/amqp.util';
import { EXCHANGE_NAME } from '../../lib/amqp/constants';
import { EventsModule } from '../../lib/amqp/events.module';
import { type DomainEventHandler, OnDomainEvent } from '../../lib/application/on-domain-event.decorator';
import type { DomainEvent } from '../../lib/domain-event';
import { Inspector, TestVhost } from './support/broker';
import { fastModuleOptions, loggedWith, type Logs, muteLogs, publishEvent, sleep } from './support/service';

@OnDomainEvent(MoneyTakenEvent, 'int-projection')
class ProjectionHandler implements DomainEventHandler<MoneyTakenEvent> {
  readonly received: MoneyTakenEvent[] = [];

  handle(event: MoneyTakenEvent): void {
    this.received.push(event);
  }
}

@OnDomainEvent(SnackBoughtEvent, 'int-snacks')
class SnackBoughtHandler implements DomainEventHandler<SnackBoughtEvent> {
  readonly received: SnackBoughtEvent[] = [];

  handle(event: SnackBoughtEvent): void {
    this.received.push(event);
  }
}

@OnDomainEvent(MoneyLoadedEvent, 'int-conflict')
class ConflictingHandler implements DomainEventHandler<MoneyLoadedEvent> {
  handle(): void {
    return undefined;
  }
}

@Injectable()
class Resource implements OnApplicationShutdown {
  open = true;

  onApplicationShutdown(): void {
    this.open = false;
  }
}

@OnDomainEvent(MoneyLoadedEvent, 'int-slow')
class SlowHandler implements DomainEventHandler<MoneyLoadedEvent> {
  readonly started = deferred();
  readonly release = deferred();
  resourceOpenAtTheEnd: boolean | undefined;

  constructor(private readonly resource: Resource) {}

  async handle(): Promise<void> {
    this.started.resolve();
    await this.release.promise;
    this.resourceOpenAtTheEnd = this.resource.open;
  }
}

describe('EventsModule against RabbitMQ', () => {
  const vhost = new TestVhost('events-int-module');
  const projectionQueue = 'q.int-test.atm.money-taken.int-projection';
  let inspector: Inspector;
  let logs: Logs;

  const compile = (...providers: Provider[]) =>
    Test.createTestingModule({
      imports: [LoggerModule, EventsModule.forRootAsync({ useFactory: () => fastModuleOptions(vhost.url()) })],
      providers,
    }).compile();

  const aMoneyTakenEvent = () =>
    new MoneyTakenEvent({
      aggregateId: Id.generate(),
      aggregateType: AggregateType.Atm,
      payload: { takenMoney: [0, 0, 0, 1, 0, 0], fee: '0.01' },
    });

  const publishBody = (event: DomainEvent<Record<string, unknown>>, body: Record<string, unknown>) =>
    inspector.publish(EXCHANGE_NAME, `event.${event.eventType}`, EJSON.stringify(body), {
      messageId: event.eventId,
      type: event.eventType,
    });

  const failedDeliveriesFrom = (queue: string) =>
    logs.error.mock.calls.filter(
      ([message]) => typeof message === 'string' && message.startsWith(`Handling a message from ${queue} failed`),
    );

  beforeAll(async () => {
    await vhost.create();
    inspector = await Inspector.open(vhost);
  });

  beforeEach(() => {
    logs = muteLogs();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await inspector.close();
    await vhost.delete();
  });

  it('should hand a published event to its handler as an instance of the event', async () => {
    const module = await compile(ProjectionHandler);
    await module.init();
    const event = new MoneyTakenEvent({
      aggregateId: Id.generate(),
      aggregateType: AggregateType.Atm,
      payload: { takenMoney: [0, 0, 0, 1, 0, 0], fee: '0.01' },
    });

    await publishEvent(module.get(AmqpService), event);

    const handler = module.get(ProjectionHandler);
    await vi.waitFor(() => expect(handler.received).toHaveLength(1));
    expect(handler.received[0]).toBeInstanceOf(MoneyTakenEvent);
    expect(handler.received[0]).toStrictEqual(event);
    await module.close();
  });

  it('should hand over a message written before schema versions as version 1', async () => {
    const module = await compile(ProjectionHandler);
    await module.init();
    const event = aMoneyTakenEvent();

    await publishBody(event, Object.fromEntries(Object.entries(event).filter(([key]) => key !== 'schemaVersion')));

    const handler = module.get(ProjectionHandler);
    await vi.waitFor(() => expect(handler.received).toHaveLength(1));
    expect(handler.received[0]).toStrictEqual(event);
    expect(handler.received[0]?.schemaVersion).toBe(1);
    await module.close();
  });

  it('should hand over a version 1 event as the current version of its class', async () => {
    const module = await compile(SnackBoughtHandler);
    await module.init();
    const snack = { slotPosition: 1, snackPileQuantity: 9, snackId: Id.generate().value };
    const event = new SnackBoughtEvent({
      aggregateId: Id.generate(),
      aggregateType: AggregateType.SnackMachine,
      payload: { ...snack, snackPrice: null },
    });

    await publishBody(event, { ...Object.fromEntries(Object.entries(event)), schemaVersion: 1, payload: snack });

    const handler = module.get(SnackBoughtHandler);
    await vi.waitFor(() => expect(handler.received).toHaveLength(1));
    expect(handler.received).toStrictEqual([event]);
    expect(handler.received[0]?.schemaVersion).toBe(2);
    await module.close();
  });

  it('should dead-letter a message of a newer schema version at its first delivery, without handing it over', async () => {
    const module = await compile(ProjectionHandler);
    await module.init();
    await inspector.run((channel) => channel.purgeQueue(deadLetterQueueOf(projectionQueue)));
    const event = aMoneyTakenEvent();
    const body = { ...Object.fromEntries(Object.entries(event)), schemaVersion: 2 };

    await publishBody(event, body);

    await vi.waitFor(async () => expect(await inspector.messageCount(deadLetterQueueOf(projectionQueue))).toBe(1), {
      timeout: 5_000,
    });
    const deadLetter = await inspector.get(deadLetterQueueOf(projectionQueue));
    assert(deadLetter, 'the message should be dead-lettered');
    expect(deadLetter.content.toString()).toBe(EJSON.stringify(body));
    expect(deadLetter.properties.messageId).toBe(event.eventId);
    expect(deadLetter.properties.headers?.['x-first-death-reason']).toBe('rejected');
    expect(failedDeliveriesFrom(projectionQueue)).toHaveLength(1);
    expect(loggedWith(logs.error, 'atm.money-taken has schema version 2, expected 1')).toBe(true);
    expect(module.get(ProjectionHandler).received).toStrictEqual([]);
    await module.close();
  });

  it("should fail to initialise when the broker refuses a handler's queue, naming the broker's reason", async () => {
    await inspector.run((channel) =>
      channel.assertQueue('q.int-test.money.loaded.int-conflict', {
        durable: true,
        arguments: { 'x-queue-type': 'quorum' },
      }),
    );
    const module = await compile(ConflictingHandler);

    await expect(module.init()).rejects.toThrow(/PRECONDITION_FAILED - inequivalent arg/);

    await module.close();
  });

  it('should keep resources open until a running handler has finished during shutdown', async () => {
    const module = await compile(SlowHandler, Resource);
    await module.init();
    const handler = module.get(SlowHandler);
    await publishEvent(
      module.get(AmqpService),
      new MoneyLoadedEvent({
        aggregateId: Id.generate(),
        aggregateType: AggregateType.Atm,
        payload: { loadedMoney: [1, 0, 0, 0, 0, 0] },
      }),
    );
    await handler.started.promise;

    const closing = module.close();
    await sleep(200);
    handler.release.resolve();
    await closing;

    expect(handler.resourceOpenAtTheEnd).toBe(true);
    await expect(inspector.messageCount('q.int-test.money.loaded.int-slow')).resolves.toBe(0);
  });
});
