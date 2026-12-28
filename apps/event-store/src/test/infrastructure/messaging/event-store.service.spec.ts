import { EntityManager, MikroORM, RequestContext } from '@mikro-orm/core';
import { ReflectMetadataProvider } from '@mikro-orm/decorators/legacy';
import { PostgreSqlDriver } from '@mikro-orm/postgresql';
import { Test } from '@nestjs/testing';
import { AggregateType, EventType } from '@vending-machines/events';
import { AmqpService, InvalidEventError, type Subscription } from '@vending-machines/events/amqp';
import { EJSON } from 'bson';
import { randomUUIDv7 } from 'node:crypto';
import { EventStoreRepository } from '../../../application/ports/event-store.repository';
import { EventStoreService } from '../../../infrastructure/messaging/event-store.service';
import EventStoreEntity from '../../../infrastructure/persistence/event-store.entity';

describe('EventStoreService', () => {
  const orm = new MikroORM({
    driver: PostgreSqlDriver,
    dbName: 'unused',
    metadataProvider: ReflectMetadataProvider,
    entities: [EventStoreEntity],
  });
  const amqpService = { subscribe: vi.fn<AmqpService['subscribe']>() };
  const eventStoreRepository = { save: vi.fn<EventStoreRepository['save']>() };
  let subscription: Subscription;
  let deliver: (message: string) => Promise<void>;

  const anEvent = () => ({
    eventId: randomUUIDv7(),
    eventType: EventType.AtmCreated,
    schemaVersion: 1,
    timestamp: new Date(),
    aggregateId: randomUUIDv7(),
    aggregateType: AggregateType.Atm,
    payload: {},
  });

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      providers: [
        EventStoreService,
        { provide: MikroORM, useValue: orm },
        { provide: AmqpService, useValue: amqpService },
        { provide: EventStoreRepository, useValue: eventStoreRepository },
      ],
    }).compile();

    await module.get(EventStoreService).onApplicationBootstrap();

    // Vitest clears mock calls before each test, so keep the subscription made during bootstrap.
    const lastCall = amqpService.subscribe.mock.lastCall;
    if (!lastCall) {
      throw new Error('EventStoreService did not subscribe');
    }
    [subscription] = lastCall;
    deliver = async (message) => {
      await subscription.handler(Buffer.from(message));
    };
  });

  afterEach(() => {
    eventStoreRepository.save.mockReset();
  });

  it('should subscribe to every event', () => {
    expect(subscription).toStrictEqual({
      queue: 'q.event-store',
      routingKey: 'event.#',
      handler: expect.any(Function),
    });
  });

  it('should store the decoded event', async () => {
    const event = anEvent();

    await deliver(EJSON.stringify(event));

    expect(eventStoreRepository.save).toHaveBeenCalledWith(event);
  });

  it('should store the schema version of the event', async () => {
    const event = { ...anEvent(), schemaVersion: 2 };

    await deliver(EJSON.stringify(event));

    expect(eventStoreRepository.save).toHaveBeenCalledWith(event);
  });

  it('should store an event written without a schema version as version 1', async () => {
    const event = anEvent();
    const legacyBody = Object.fromEntries(Object.entries(event).filter(([key]) => key !== 'schemaVersion'));

    await deliver(EJSON.stringify(legacyBody));

    expect(eventStoreRepository.save).toHaveBeenCalledWith({ ...legacyBody, schemaVersion: 1 });
  });

  it('should refuse a message that is not an event and store nothing', async () => {
    await expect(deliver(JSON.stringify({ eventId: 'not-an-id' }))).rejects.toBeInstanceOf(InvalidEventError);

    expect(eventStoreRepository.save).not.toHaveBeenCalled();
  });

  it('should store each event in its own request context', async () => {
    const entityManagers: (EntityManager | undefined)[] = [];
    eventStoreRepository.save.mockImplementation(() => {
      entityManagers.push(RequestContext.getEntityManager());
    });

    await deliver(EJSON.stringify(anEvent()));
    await deliver(EJSON.stringify(anEvent()));

    expect(entityManagers).toHaveLength(2);
    expect(entityManagers[0]).toBeInstanceOf(EntityManager);
    expect(entityManagers[1]).toBeInstanceOf(EntityManager);
    expect(entityManagers[0]).not.toBe(entityManagers[1]);
    expect(entityManagers[0]).not.toBe(orm.em);
  });

  it('should reject a message whose event cannot be stored and still store the next one', async () => {
    const failing = anEvent();
    const next = anEvent();
    eventStoreRepository.save.mockRejectedValueOnce(new Error('Insert failed'));

    await expect(deliver(EJSON.stringify(failing))).rejects.toThrow('Insert failed');
    await deliver(EJSON.stringify(next));

    expect(eventStoreRepository.save).toHaveBeenLastCalledWith(next);
  });
});
