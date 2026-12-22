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
  };
  let inbox: MikroOrmInbox;

  const anOrm = () =>
    new MikroORM({ dbName: 'unused', metadataProvider: ReflectMetadataProvider, entities: [InboxEntity] });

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
      const query = anOrm()
        .em.createQueryBuilder(InboxEntity)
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
    const olderThan = new Date('2026-11-10T03:00:00.000Z');

    it('should delete at most the given number of records processed before the date, the oldest first', async () => {
      const { em } = anOrm();
      const execute = vi.spyOn(em.getConnection(), 'execute').mockResolvedValueOnce({ affectedRows: 0 });

      await new MikroOrmInbox(em).prune(olderThan, 500);

      expect(execute.mock.calls.map(([query, params]) => ({ query, params }))).toStrictEqual([
        {
          query:
            'delete from "inbox" where ctid in (select ctid from "inbox" as "i0" where "i0"."processed_at" < ? order by "i0"."processed_at" asc limit ?)',
          params: [olderThan, 500],
        },
      ]);
    });

    it('should return how many records it deleted', async () => {
      const { em } = anOrm();
      vi.spyOn(em.getConnection(), 'execute').mockResolvedValueOnce({ affectedRows: 3 });

      await expect(new MikroOrmInbox(em).prune(olderThan, 500)).resolves.toBe(3);
    });

    it('should index the processing time, so that a prune does not scan the whole inbox', async () => {
      await expect(anOrm().schema.getCreateSchemaSQL()).resolves.toContain(
        'create index "inbox_processed_at_index" on "inbox" ("processed_at");',
      );
    });
  });
});
