import { MikroORM } from '@mikro-orm/core';
import { Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@vending-machines/config';
import { AggregateType, EventType } from '@vending-machines/events';
import { AmqpService } from '@vending-machines/events/amqp';
import { LoggerModule } from '@vending-machines/logger';
import { EJSON } from 'bson';
import { randomUUIDv7 } from 'node:crypto';
import { eventStoreEnv } from '../../config/event-store.env';
import { EventStoreConsumer } from '../../infrastructure/messaging/event-store.consumer';
import { DatabaseModule } from '../../infrastructure/persistence/database.module';
import EventStoreEntity from '../../infrastructure/persistence/event-store.entity';

describe('EventStoreConsumer against PostgreSQL', () => {
  const amqpService = { subscribe: vi.fn<AmqpService['subscribe']>(async () => undefined) };
  let module: TestingModule;
  let orm: MikroORM;
  let consumer: EventStoreConsumer;

  const anEvent = () => ({
    eventId: randomUUIDv7(),
    eventType: EventType.MoneyTaken,
    schemaVersion: 1,
    timestamp: new Date(),
    aggregateId: randomUUIDv7(),
    aggregateType: AggregateType.Atm,
    payload: { takenMoney: [0, 0, 0, 1, 0, 0], fee: '0.01' },
  });

  const bodyOf = (event: Record<string, unknown>): Buffer => Buffer.from(EJSON.stringify(event));

  const storedEvents = async () =>
    (await orm.em.fork().find(EventStoreEntity, {})).map(
      ({ event_id, event_type, schema_version, timestamp, aggregate_id, aggregate_type, payload }) => ({
        eventId: event_id,
        eventType: event_type,
        schemaVersion: schema_version,
        timestamp,
        aggregateId: aggregate_id,
        aggregateType: aggregate_type,
        payload,
      }),
    );

  beforeAll(async () => {
    vi.spyOn(Logger, 'log').mockImplementation(() => undefined);
    module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot(eventStoreEnv), LoggerModule, DatabaseModule],
      providers: [EventStoreConsumer, { provide: AmqpService, useValue: amqpService }],
    }).compile();
    await module.init();
    orm = module.get(MikroORM);
    consumer = module.get(EventStoreConsumer);
  });

  beforeEach(async () => {
    await orm.schema.clear();
  });

  afterAll(async () => {
    await module.close();
    vi.restoreAllMocks();
  });

  it('should store an event written without a schema version as version 1', async () => {
    const event = anEvent();
    const legacyBody = Object.fromEntries(Object.entries(event).filter(([key]) => key !== 'schemaVersion'));

    await consumer.storeEvent(bodyOf(legacyBody));

    await expect(storedEvents()).resolves.toStrictEqual([{ ...legacyBody, schemaVersion: 1 }]);
  });

  it('should store the schema version of the event', async () => {
    const event = { ...anEvent(), schemaVersion: 2 };

    await consumer.storeEvent(bodyOf(event));

    await expect(storedEvents()).resolves.toStrictEqual([event]);
  });

  it('should store an event delivered twice once', async () => {
    const event = anEvent();

    await consumer.storeEvent(bodyOf(event));
    await consumer.storeEvent(bodyOf(event));

    await expect(storedEvents()).resolves.toStrictEqual([event]);
  });

  it('should store an event delivered twice at the same time once', async () => {
    const event = anEvent();

    await Promise.all([consumer.storeEvent(bodyOf(event)), consumer.storeEvent(bodyOf(event))]);

    await expect(storedEvents()).resolves.toStrictEqual([event]);
  });

  it('should keep the schema version in an integer column that is not null and defaults to 1', async () => {
    await expect(
      orm.em
        .getConnection()
        .execute(
          "select data_type, is_nullable, column_default from information_schema.columns where table_schema = 'public' and table_name = 'event_store' and column_name = 'schema_version'",
        ),
    ).resolves.toStrictEqual([{ data_type: 'integer', is_nullable: 'NO', column_default: '1' }]);
  });
});
