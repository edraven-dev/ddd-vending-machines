import { MikroORM, RequestContext } from '@mikro-orm/core';
import { Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@vending-machines/config';
import { Inbox } from '@vending-machines/events/application';
import { InboxEntity } from '@vending-machines/events/inbox';
import { LoggerModule } from '@vending-machines/logger';
import { randomUUIDv7 } from 'node:crypto';
import type { MockInstance } from 'vitest';
import { managementEnv } from '../../config/management.env';
import { PruneInboxProcessor } from '../../infrastructure/jobs/prune-inbox.processor';
import { DatabaseModule } from '../../infrastructure/persistence/database.module';

type InboxRecord = { consumer: string; eventId: string; processedAt: Date };

const DAY_MS = 24 * 60 * 60 * 1_000;

describe('PruneInboxProcessor against PostgreSQL', () => {
  const now = new Date('2026-12-10T03:00:00.000Z');
  const cutoff = new Date('2026-11-10T03:00:00.000Z');
  let module: TestingModule;
  let orm: MikroORM;
  let processor: PruneInboxProcessor;
  let inbox: Inbox;
  let logInfo: MockInstance<typeof Logger.log>;

  const aRecord = (consumer: string, processedAt: Date): InboxRecord => ({
    consumer,
    eventId: randomUUIDv7(),
    processedAt,
  });

  const store = async (records: InboxRecord[]): Promise<void> => {
    await orm.em.fork().insertMany(InboxEntity, records);
  };

  const storedEventIds = async (): Promise<string[]> =>
    (await orm.em.fork().find(InboxEntity, {})).map(({ eventId }) => eventId).sort();

  const pruneAt = async (at: Date): Promise<void> => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(at);
    try {
      await processor.process();
    } finally {
      vi.useRealTimers();
    }
  };

  beforeAll(async () => {
    logInfo = vi.spyOn(Logger, 'log').mockImplementation(() => undefined);
    module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot(managementEnv), LoggerModule, DatabaseModule],
      providers: [PruneInboxProcessor],
    }).compile();
    await module.init();
    orm = module.get(MikroORM);
    processor = module.get(PruneInboxProcessor);
    inbox = module.get<Inbox>(Inbox);
  });

  beforeEach(async () => {
    await orm.schema.clear();
  });

  afterAll(async () => {
    await orm.schema.clear();
    await module.close();
    vi.restoreAllMocks();
  });

  it('should delete the records of every consumer processed before the cutoff and keep the ones at or after it', async () => {
    const pruned: InboxRecord[] = [];
    const kept: InboxRecord[] = [];
    for (const consumer of ['head-office-balance', 'another-consumer']) {
      pruned.push(
        aRecord(consumer, new Date(now.getTime() - 365 * DAY_MS)),
        aRecord(consumer, new Date(cutoff.getTime() - 1)),
      );
      kept.push(
        aRecord(consumer, cutoff),
        aRecord(consumer, new Date(cutoff.getTime() + 1)),
        aRecord(consumer, new Date(now.getTime() - 29 * DAY_MS)),
        aRecord(consumer, now),
      );
    }
    await store([...pruned, ...kept]);

    await pruneAt(now);

    await expect(storedEventIds()).resolves.toStrictEqual(kept.map(({ eventId }) => eventId).sort());
    expect(logInfo).toHaveBeenCalledWith(
      'Pruned 4 inbox records processed before 2026-11-10T03:00:00.000Z',
      'PruneInboxProcessor',
    );
  });

  it('should prune batch after batch when the expired records do not fit in one, and keep the newer ones', async () => {
    await orm.em
      .getConnection()
      .execute(
        `insert into "inbox" ("consumer", "event_id", "processed_at") select 'head-office-balance', gen_random_uuid(), ?::timestamptz - n * interval '1 ms' from generate_series(1, 20001) as n`,
        [cutoff],
      );
    const kept = [aRecord('head-office-balance', cutoff), aRecord('head-office-balance', now)];
    await store(kept);
    const prune = vi.spyOn(inbox, 'prune');

    await pruneAt(now);

    expect(prune.mock.settledResults.map(({ value }) => value)).toStrictEqual([10_000, 10_000, 1]);
    await expect(storedEventIds()).resolves.toStrictEqual(kept.map(({ eventId }) => eventId).sort());
    expect(logInfo).toHaveBeenCalledWith(
      'Pruned 20001 inbox records processed before 2026-11-10T03:00:00.000Z',
      'PruneInboxProcessor',
    );
  });

  it('should delete only the oldest records and return how many when more are expired than the limit allows', async () => {
    const processedDaysAgo = (days: number) => aRecord('head-office-balance', new Date(now.getTime() - days * DAY_MS));
    const kept = [31, 40, 1].map(processedDaysAgo);
    const pruned = [60, 50].map(processedDaysAgo);
    await store([...kept, ...pruned]);

    await expect(inbox.prune(cutoff, 2)).resolves.toBe(2);

    await expect(storedEventIds()).resolves.toStrictEqual(kept.map(({ eventId }) => eventId).sort());
  });

  it('should log that it pruned nothing when no record is older than the cutoff', async () => {
    await store([aRecord('head-office-balance', cutoff)]);

    await pruneAt(now);

    await expect(storedEventIds()).resolves.toHaveLength(1);
    expect(logInfo).toHaveBeenCalledWith(
      'Pruned 0 inbox records processed before 2026-11-10T03:00:00.000Z',
      'PruneInboxProcessor',
    );
  });

  it('should prune outside a request context, although the global entity manager refuses context-specific work', async () => {
    await store([aRecord('head-office-balance', new Date(cutoff.getTime() - 1))]);
    expect(RequestContext.currentRequestContext()).toBeUndefined();
    await expect(orm.em.find(InboxEntity, {})).rejects.toThrow(
      'Using global EntityManager instance methods for context specific actions is disallowed',
    );

    await pruneAt(now);

    await expect(storedEventIds()).resolves.toStrictEqual([]);
  });

  it('should still deduplicate an event recorded 29 days ago after a prune', async () => {
    const recent = aRecord('head-office-balance', new Date(now.getTime() - 29 * DAY_MS));
    await store([recent]);

    await pruneAt(now);

    await expect(inbox.tryRecord(recent.consumer, recent.eventId)).resolves.toBe(false);
  });

  it('should record again an event that was recorded more than 30 days ago and pruned', async () => {
    const expired = aRecord('head-office-balance', new Date(now.getTime() - 31 * DAY_MS));
    await store([expired]);

    await pruneAt(now);

    await expect(inbox.tryRecord(expired.consumer, expired.eventId)).resolves.toBe(true);
  });

  it('should index the inbox by the processing time', async () => {
    await expect(
      orm.em
        .getConnection()
        .execute(
          "select indexdef from pg_indexes where schemaname = 'public' and tablename = 'inbox' and indexname = 'inbox_processed_at_index'",
        ),
    ).resolves.toStrictEqual([
      { indexdef: 'CREATE INDEX inbox_processed_at_index ON public.inbox USING btree (processed_at)' },
    ]);
  });
});
