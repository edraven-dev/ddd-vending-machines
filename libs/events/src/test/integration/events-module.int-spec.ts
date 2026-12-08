import { Injectable, type OnApplicationShutdown, type Provider } from '@nestjs/common';
import { EventPublisher as NestEventPublisher } from '@nestjs/cqrs';
import { Test } from '@nestjs/testing';
import { AggregateRoot, Id } from '@vending-machines/shared';
import { BalanceChangedEvent, MoneyLoadedEvent } from '../../event-declarations';
import { AggregateType } from '../../lib/aggregate-type';
import { deferred } from '../../lib/amqp/amqp.util';
import { EventsModule } from '../../lib/events.module';
import { type DomainEventHandler, OnDomainEvent } from '../../lib/on-domain-event.decorator';
import { Inspector, TestVhost } from './support/broker';
import { fastModuleOptions, muteLogs, sleep } from './support/service';

class TestAggregate extends AggregateRoot {}

@OnDomainEvent(BalanceChangedEvent, 'int-projection')
class ProjectionHandler implements DomainEventHandler<BalanceChangedEvent> {
  readonly received: BalanceChangedEvent[] = [];

  handle(event: BalanceChangedEvent): void {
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
  let inspector: Inspector;

  const compile = (...providers: Provider[]) =>
    Test.createTestingModule({
      imports: [EventsModule.forRoot(fastModuleOptions(vhost.url()))],
      providers,
    }).compile();

  const commit = async (
    publisher: NestEventPublisher,
    event: BalanceChangedEvent | MoneyLoadedEvent,
  ): Promise<void> => {
    const aggregate = publisher.mergeObjectContext(new TestAggregate(Id.generate()));
    aggregate.apply(event);
    await aggregate.commit();
  };

  beforeAll(async () => {
    await vhost.create();
    inspector = await Inspector.open(vhost);
  });

  beforeEach(() => {
    muteLogs();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await inspector.close();
    await vhost.delete();
  });

  it('should hand an event that an aggregate committed to its handler as an instance of the event', async () => {
    const module = await compile(ProjectionHandler);
    await module.init();
    const event = new BalanceChangedEvent({
      aggregateId: Id.generate(),
      aggregateType: AggregateType.Atm,
      payload: { delta: '0.01' },
    });

    await commit(module.get(NestEventPublisher), event);

    const handler = module.get(ProjectionHandler);
    await vi.waitFor(() => expect(handler.received).toHaveLength(1));
    expect(handler.received[0]).toBeInstanceOf(BalanceChangedEvent);
    expect(handler.received[0]).toStrictEqual(event);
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
    await commit(
      module.get(NestEventPublisher),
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
