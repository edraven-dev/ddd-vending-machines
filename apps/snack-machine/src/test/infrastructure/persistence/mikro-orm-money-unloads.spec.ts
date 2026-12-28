import { EntityManager } from '@mikro-orm/core';
import { ReflectMetadataProvider } from '@mikro-orm/decorators/legacy';
import { MikroORM } from '@mikro-orm/postgresql';
import { Test } from '@nestjs/testing';
import { Id, Money } from '@vending-machines/shared';
import { MoneyEmbeddable } from '@vending-machines/shared/database';
import { MikroOrmMoneyUnloads } from '../../../infrastructure/persistence/mikro-orm-money-unloads';
import MoneyUnloadEntity from '../../../infrastructure/persistence/money-unload.entity';

describe('MikroOrmMoneyUnloads', () => {
  const operationId = Id.generate();
  const snackMachineId = Id.generate();
  const entityManagerMock = {
    findOne:
      vi.fn<
        (entityName: typeof MoneyUnloadEntity, where: { operationId: string }) => Promise<MoneyUnloadEntity | null>
      >(),
    insert:
      vi.fn<
        (
          entityName: typeof MoneyUnloadEntity,
          data: Pick<MoneyUnloadEntity, 'operationId' | 'snackMachineId' | 'money'>,
        ) => Promise<string>
      >(),
  };
  let moneyUnloads: MikroOrmMoneyUnloads;

  const aReceipt = (): MoneyUnloadEntity => {
    const receipt = new MoneyUnloadEntity();
    receipt.operationId = operationId.value;
    receipt.snackMachineId = snackMachineId.value;
    receipt.money = Object.assign(new MoneyEmbeddable(), {
      oneCentCount: 1,
      tenCentCount: 2,
      quarterCount: 3,
      oneDollarCount: 4,
      fiveDollarCount: 5,
      twentyDollarCount: 6,
    });
    receipt.unloadedAt = new Date('2026-12-10T12:00:00.000Z');
    return receipt;
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      providers: [MikroOrmMoneyUnloads, { provide: EntityManager, useValue: entityManagerMock }],
    }).compile();

    moneyUnloads = module.get(MikroOrmMoneyUnloads);
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  describe('#find', () => {
    it('should look the receipt up by the operation id', async () => {
      entityManagerMock.findOne.mockResolvedValueOnce(null);

      await moneyUnloads.find(operationId);

      expect(entityManagerMock.findOne.mock.calls).toStrictEqual([
        [MoneyUnloadEntity, { operationId: operationId.value }],
      ]);
    });

    it('should return null when the operation has no receipt', async () => {
      entityManagerMock.findOne.mockResolvedValueOnce(null);

      await expect(moneyUnloads.find(operationId)).resolves.toBeNull();
    });

    it('should return the money of the receipt', async () => {
      entityManagerMock.findOne.mockResolvedValueOnce(aReceipt());

      await expect(moneyUnloads.find(operationId)).resolves.toStrictEqual(new Money(1, 2, 3, 4, 5, 6));
    });
  });

  describe('#record', () => {
    it('should insert the receipt of the money unloaded from the snack machine under the operation id', async () => {
      entityManagerMock.insert.mockResolvedValueOnce(operationId.value);

      await moneyUnloads.record(operationId, snackMachineId, new Money(1, 2, 3, 4, 5, 6));

      expect(entityManagerMock.insert.mock.calls).toStrictEqual([
        [
          MoneyUnloadEntity,
          {
            operationId: operationId.value,
            snackMachineId: snackMachineId.value,
            money: {
              oneCentCount: 1,
              tenCentCount: 2,
              quarterCount: 3,
              oneDollarCount: 4,
              fiveDollarCount: 5,
              twentyDollarCount: 6,
            },
          },
        ],
      ]);
    });

    it('should fail when the receipt cannot be inserted', async () => {
      entityManagerMock.insert.mockRejectedValueOnce(new Error('duplicate key value violates "money_unload_pkey"'));

      await expect(moneyUnloads.record(operationId, snackMachineId, Money.Dollar)).rejects.toThrow(
        'duplicate key value violates "money_unload_pkey"',
      );
    });

    it('should insert the money into the six count columns of the receipt', () => {
      const orm = new MikroORM({
        dbName: 'unused',
        metadataProvider: ReflectMetadataProvider,
        entities: [MoneyUnloadEntity],
      });

      const query = orm.em
        .createQueryBuilder(MoneyUnloadEntity)
        .insert({
          operationId: operationId.value,
          snackMachineId: snackMachineId.value,
          money: {
            oneCentCount: 1,
            tenCentCount: 2,
            quarterCount: 3,
            oneDollarCount: 4,
            fiveDollarCount: 5,
            twentyDollarCount: 6,
          },
        })
        .getQuery();

      expect(query).toBe(
        'insert into "money_unload" ("operation_id", "snack_machine_id", "money_one_cent_count", "money_ten_cent_count", "money_quarter_count", "money_one_dollar_count", "money_five_dollar_count", "money_twenty_dollar_count") values (?, ?, ?, ?, ?, ?, ?, ?) returning "unloaded_at"',
      );
    });
  });

  describe('table', () => {
    it('should keep one receipt per operation id with the unloaded money and the time of the unload', async () => {
      const orm = new MikroORM({
        dbName: 'unused',
        metadataProvider: ReflectMetadataProvider,
        entities: [MoneyUnloadEntity],
      });

      await expect(orm.schema.getCreateSchemaSQL()).resolves.toContain(
        'create table "money_unload" ("operation_id" uuid not null, "snack_machine_id" uuid not null, "money_one_cent_count" int not null, "money_ten_cent_count" int not null, "money_quarter_count" int not null, "money_one_dollar_count" int not null, "money_five_dollar_count" int not null, "money_twenty_dollar_count" int not null, "unloaded_at" timestamptz not null default current_timestamp, primary key ("operation_id"));',
      );
    });
  });
});
