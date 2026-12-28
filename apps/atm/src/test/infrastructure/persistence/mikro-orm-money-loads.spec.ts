import { ReflectMetadataProvider } from '@mikro-orm/decorators/legacy';
import { EntityManager, MikroORM } from '@mikro-orm/postgresql';
import { Test } from '@nestjs/testing';
import { Id } from '@vending-machines/shared';
import { MikroOrmMoneyLoads } from '../../../infrastructure/persistence/mikro-orm-money-loads';
import MoneyLoadEntity from '../../../infrastructure/persistence/money-load.entity';

describe('MikroOrmMoneyLoads', () => {
  const operationId = Id.generate();
  const atmId = Id.generate();
  const queryBuilder = {
    insert: vi.fn<(data: Pick<MoneyLoadEntity, 'operationId' | 'atmId'>) => unknown>().mockReturnThis(),
    onConflict: vi.fn<(fields: keyof MoneyLoadEntity) => unknown>().mockReturnThis(),
    ignore: vi.fn<() => unknown>().mockReturnThis(),
    execute: vi.fn<(method: 'run') => Promise<{ affectedRows: number }>>(),
  };
  const entityManagerMock = {
    count: vi.fn<(entityName: typeof MoneyLoadEntity, where: { operationId: string }) => Promise<number>>(),
    createQueryBuilder: vi.fn<(entityName: typeof MoneyLoadEntity) => typeof queryBuilder>(() => queryBuilder),
  };
  let moneyLoads: MikroOrmMoneyLoads;

  const anOrm = () =>
    new MikroORM({ dbName: 'unused', metadataProvider: ReflectMetadataProvider, entities: [MoneyLoadEntity] });

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      providers: [MikroOrmMoneyLoads, { provide: EntityManager, useValue: entityManagerMock }],
    }).compile();

    moneyLoads = module.get(MikroOrmMoneyLoads);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('#exists', () => {
    it('should count the receipts of the operation', async () => {
      entityManagerMock.count.mockResolvedValueOnce(0);

      await moneyLoads.exists(operationId);

      expect(entityManagerMock.count.mock.calls).toStrictEqual([[MoneyLoadEntity, { operationId: operationId.value }]]);
    });

    it('should return true when the operation has a receipt', async () => {
      entityManagerMock.count.mockResolvedValueOnce(1);

      await expect(moneyLoads.exists(operationId)).resolves.toBe(true);
    });

    it('should return false when the operation has no receipt', async () => {
      entityManagerMock.count.mockResolvedValueOnce(0);

      await expect(moneyLoads.exists(operationId)).resolves.toBe(false);
    });
  });

  describe('#tryRecord', () => {
    it('should insert the operation for the atm and ignore a conflict on the operation id', async () => {
      queryBuilder.execute.mockResolvedValueOnce({ affectedRows: 1 });

      await moneyLoads.tryRecord(operationId, atmId);

      expect(entityManagerMock.createQueryBuilder.mock.calls).toStrictEqual([[MoneyLoadEntity]]);
      expect(queryBuilder.insert.mock.calls).toStrictEqual([[{ operationId: operationId.value, atmId: atmId.value }]]);
      expect(queryBuilder.onConflict.mock.calls).toStrictEqual([['operationId']]);
      expect(queryBuilder.ignore).toHaveBeenCalledOnce();
      expect(queryBuilder.execute.mock.calls).toStrictEqual([['run']]);
    });

    it('should return true when the operation was recorded now', async () => {
      queryBuilder.execute.mockResolvedValueOnce({ affectedRows: 1 });

      await expect(moneyLoads.tryRecord(operationId, atmId)).resolves.toBe(true);
    });

    it('should return false when the operation was recorded already', async () => {
      queryBuilder.execute.mockResolvedValueOnce({ affectedRows: 0 });

      await expect(moneyLoads.tryRecord(operationId, atmId)).resolves.toBe(false);
    });

    it('should build an insert that does nothing when the operation was recorded already', () => {
      const query = anOrm()
        .em.createQueryBuilder(MoneyLoadEntity)
        .insert({ operationId: operationId.value, atmId: atmId.value })
        .onConflict('operationId')
        .ignore()
        .getQuery();

      expect(query).toBe(
        'insert into "money_load" ("operation_id", "atm_id") values (?, ?) on conflict ("operation_id") do nothing returning "loaded_at"',
      );
    });

    it('should keep one receipt per operation id, stamped with the time of the load', async () => {
      await expect(anOrm().schema.getCreateSchemaSQL()).resolves.toContain(
        'create table "money_load" ("operation_id" uuid not null, "atm_id" uuid not null, "loaded_at" timestamptz not null default current_timestamp, primary key ("operation_id"));',
      );
    });
  });
});
