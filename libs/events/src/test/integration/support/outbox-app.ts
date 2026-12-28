import { MikroORM, RequestContext } from '@mikro-orm/core';
import { Entity, PrimaryKey } from '@mikro-orm/decorators/legacy';
import { MikroOrmModule } from '@mikro-orm/nestjs';
import type { Options } from '@mikro-orm/postgresql';
import { Test, type TestingModule } from '@nestjs/testing';
import { LoggerModule } from '@vending-machines/logger';
import { randomUUIDv7 } from 'node:crypto';
import { AmqpService } from '../../../lib/amqp/amqp.service';
import { EventsModule } from '../../../lib/amqp/events.module';
import { Outbox } from '../../../lib/outbox/outbox';
import { OutboxRelay } from '../../../lib/outbox/outbox-relay';
import { OutboxRelayModule } from '../../../lib/outbox/outbox-relay.module';
import type { OutboxRelayModuleOptions } from '../../../lib/outbox/outbox-relay.options';
import { OutboxEntity } from '../../../lib/outbox/outbox.entity';
import { OutboxModule } from '../../../lib/outbox/outbox.module';
import { databaseOptions } from './database';
import { fastModuleOptions, type ServiceOverrides } from './service';

@Entity({ tableName: 'outbox_test_record' })
export class TestRecordEntity {
  @PrimaryKey({ type: 'uuid' })
  id!: string;
}

export const OUTBOX_TEST_ENTITIES = [OutboxEntity, TestRecordEntity];

export const resetDatabase = async (): Promise<void> => {
  const orm = await MikroORM.init(databaseOptions({ entities: OUTBOX_TEST_ENTITIES }));
  try {
    await orm.schema.ensureDatabase();
    await orm.schema.update();
    await orm.schema.clear();
  } finally {
    await orm.close();
  }
};

export interface OutboxAppOptions {
  amqpUrl: string;
  database?: Options;
  relay?: OutboxRelayModuleOptions | false;
  amqp?: ServiceOverrides;
}

export interface OutboxApp {
  readonly module: TestingModule;
  readonly orm: MikroORM;
  readonly outbox: Outbox;
  readonly amqpService: AmqpService;
  readonly relay: OutboxRelay | undefined;
  record(events: readonly object[], recordId?: string): Promise<void>;
  rows(): Promise<OutboxEntity[]>;
  close(): Promise<void>;
}

export const startOutboxApp = async ({
  amqpUrl,
  database = {},
  relay = {},
  amqp = {},
}: OutboxAppOptions): Promise<OutboxApp> => {
  const module = await Test.createTestingModule({
    imports: [
      MikroOrmModule.forRoot(databaseOptions({ entities: OUTBOX_TEST_ENTITIES, ...database })),
      LoggerModule,
      OutboxModule,
      EventsModule.forRootAsync({ useFactory: () => fastModuleOptions(amqpUrl, amqp) }),
      ...(relay === false ? [] : [OutboxRelayModule.forRoot({ pollIntervalMs: 100, maxRetryDelayMs: 400, ...relay })]),
    ],
  }).compile();
  await module.init();

  const orm = module.get<MikroORM>(MikroORM);
  const outbox = module.get<Outbox>(Outbox);
  let closed: Promise<void> | undefined;

  return {
    module,
    orm,
    outbox,
    amqpService: module.get(AmqpService),
    relay: relay === false ? undefined : module.get(OutboxRelay),
    record: (events, recordId = randomUUIDv7()) =>
      RequestContext.create(orm.em, async () => {
        orm.em.create(TestRecordEntity, { id: recordId }, { persist: true });
        outbox.persist(events);
        await orm.em.flush();
      }),
    rows: () => orm.em.fork().find(OutboxEntity, {}, { orderBy: { position: 'asc' } }),
    close: () => (closed ??= module.close()),
  };
};
