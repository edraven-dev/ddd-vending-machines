import { ReflectMetadataProvider } from '@mikro-orm/decorators/legacy';
import { EntityManager, MikroORM } from '@mikro-orm/postgresql';
import { Test } from '@nestjs/testing';
import { randomUUIDv7 } from 'node:crypto';
import { InboxEntity } from '../lib/inbox/inbox.entity';
import { MikroOrmInbox } from '../lib/inbox/mikro-orm-inbox';

describe('MikroOrmInbox', () => {
  const queryBuilder = {
    insert: vi.fn<(data: Pick<InboxEntity, 'consumer' | 'eventId'>) => unknown>().mockReturnThis(),
    onConflict: vi.fn<(fields: (keyof InboxEntity)[]) => unknown>().mockReturnThis(),
    ignore: vi.fn<() => unknown>().mockReturnThis(),
    execute: vi.fn<(method: 'run') => Promise<{ affectedRows: number }>>(),
  };
  const entityManagerMock = {
    createQueryBuilder: vi.fn<(entityName: typeof InboxEntity) => typeof queryBuilder>(() => queryBuilder),
    nativeDelete: vi.fn<(entityName: typeof InboxEntity, where: { processedAt: { $lt: Date } }) => Promise<number>>(),
  };
  let inbox: MikroOrmInbox;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      providers: [MikroOrmInbox, { provide: EntityManager, useValue: entityManagerMock }],
    }).compile();

    inbox = module.get(MikroOrmInbox);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('#tryRecord', () => {
    it('should insert the event for the consumer and ignore a conflict', async () => {
      queryBuilder.execute.mockResolvedValueOnce({ affectedRows: 1 });
      const eventId = randomUUIDv7();

      await inbox.tryRecord('atm.balance-changed', eventId);

      expect(entityManagerMock.createQueryBuilder).toHaveBeenCalledWith(InboxEntity);
      expect(queryBuilder.insert).toHaveBeenCalledWith({ consumer: 'atm.balance-changed', eventId });
      expect(queryBuilder.onConflict).toHaveBeenCalledWith(['consumer', 'eventId']);
      expect(queryBuilder.ignore).toHaveBeenCalledOnce();
      expect(queryBuilder.execute).toHaveBeenCalledWith('run');
    });

    it('should return true when the event was recorded now', async () => {
      queryBuilder.execute.mockResolvedValueOnce({ affectedRows: 1 });

      await expect(inbox.tryRecord('atm.balance-changed', randomUUIDv7())).resolves.toBe(true);
    });

    it('should return false when the event was already recorded', async () => {
      queryBuilder.execute.mockResolvedValueOnce({ affectedRows: 0 });

      await expect(inbox.tryRecord('atm.balance-changed', randomUUIDv7())).resolves.toBe(false);
    });

    it('should build an insert that does nothing when the event was already recorded', () => {
      const orm = new MikroORM({
        dbName: 'unused',
        metadataProvider: ReflectMetadataProvider,
        entities: [InboxEntity],
      });

      const query = orm.em
        .createQueryBuilder(InboxEntity)
        .insert({ consumer: 'atm.balance-changed', eventId: randomUUIDv7() })
        .onConflict(['consumer', 'eventId'])
        .ignore()
        .getQuery();

      expect(query).toMatch(
        /^insert into "inbox" \("consumer", "event_id"\) .* on conflict \("consumer", "event_id"\) do nothing/,
      );
    });
  });

  describe('#prune', () => {
    it('should delete only the records processed before the date', async () => {
      entityManagerMock.nativeDelete.mockResolvedValueOnce(0);
      const olderThan = new Date('2026-11-10T03:00:00.000Z');

      await inbox.prune(olderThan);

      expect(entityManagerMock.nativeDelete.mock.calls).toStrictEqual([
        [InboxEntity, { processedAt: { $lt: olderThan } }],
      ]);
    });

    it('should return how many records it deleted', async () => {
      entityManagerMock.nativeDelete.mockResolvedValueOnce(3);

      await expect(inbox.prune(new Date('2026-11-10T03:00:00.000Z'))).resolves.toBe(3);
    });

    it('should index the processing time, so that a prune does not scan the whole inbox', async () => {
      const orm = new MikroORM({
        dbName: 'unused',
        metadataProvider: ReflectMetadataProvider,
        entities: [InboxEntity],
      });

      await expect(orm.schema.getCreateSchemaSQL()).resolves.toContain(
        'create index "inbox_processed_at_index" on "inbox" ("processed_at");',
      );
    });
  });
});
