import { Migration } from '@mikro-orm/migrations';
import { type Constructor, type EntityManager, MikroORM, RequestContext } from '@mikro-orm/postgresql';
import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigModule, ConfigService } from '@vending-machines/config';
import { EventType } from '@vending-machines/events';
import { OutboxEntity } from '@vending-machines/events/outbox';
import { LoggerModule } from '@vending-machines/logger';
import { Id, Money } from '@vending-machines/shared';
import { runMigrations } from '@vending-machines/shared/database';
import Currency from 'currency.js';
import { setTimeout as sleep } from 'node:timers/promises';
import { AtmService } from '../../application/atm.service';
import { TakeMoneyCommand } from '../../application/commands/take-money.command';
import { TakeMoneyHandler } from '../../application/commands/take-money.handler';
import { type AtmEnv, atmEnv } from '../../config/atm.env';
import { AtmFactory } from '../../domain/atm.factory';
import { AtmRepository } from '../../domain/atm.repository';
import { DatabaseModule } from '../../infrastructure/persistence/database.module';
import { MikroOrmConfig } from '../../infrastructure/persistence/mikro-orm-app.config';
import defaultConfig from '../../infrastructure/persistence/mikro-orm-default.config';
import MoneyLoadEntity from '../../infrastructure/persistence/money-load.entity';

const { poolTimeoutMs, lockTimeoutMs, statementTimeoutMs, transactionTimeoutMs } = vi.hoisted(() => {
  const limits = { poolTimeoutMs: 500, lockTimeoutMs: 300, statementTimeoutMs: 600, transactionTimeoutMs: 900 };
  vi.stubEnv('DB_POOL_TIMEOUT_MS', `${limits.poolTimeoutMs}`);
  vi.stubEnv('DB_LOCK_TIMEOUT_MS', `${limits.lockTimeoutMs}`);
  vi.stubEnv('DB_STATEMENT_TIMEOUT_MS', `${limits.statementTimeoutMs}`);
  vi.stubEnv('DB_TRANSACTION_TIMEOUT_MS', `${limits.transactionTimeoutMs}`);
  return limits;
});

const LOCK_NOT_AVAILABLE = '55P03';
const QUERY_CANCELED = '57014';
const TRANSACTION_CUT = /due to transaction timeout|encountered a connection error/;

const APP_POOL_SIZE = 10;
const MIGRATION_POOL_SIZE = 2;
const MIGRATIONS_TABLE = 'database_limits_migrations';
const MIGRATED_TABLE = 'database_limits_migrated';

const earlyToleranceMs = 50;
const lateToleranceMs = 2_000;
const overrunMs = transactionTimeoutMs + 300;

const pause = (ms: number): string => `select pg_sleep(${ms / 1_000})`;
const shortPauses = Array.from({ length: 5 }, () => pause(overrunMs / 5));

const selectSessionLimits = `
  select pg_backend_pid() as "pid", jsonb_object_agg("name", "setting"::int) as "limits"
  from pg_settings
  where "name" in ('lock_timeout', 'statement_timeout', 'transaction_timeout')`;

class LongStatement extends Migration {
  override up(): void {
    this.addSql(pause(overrunMs));
    this.addSql(`create table "${MIGRATED_TABLE}" ("id" int primary key)`);
  }
}

class ShortStatements extends Migration {
  override up(): void {
    shortPauses.forEach((sql) => this.addSql(sql));
    this.addSql(`create table "${MIGRATED_TABLE}" ("id" int primary key)`);
  }
}

class TableLock extends Migration {
  override up(): void {
    this.addSql(`create table "${MIGRATED_TABLE}" ("id" int primary key)`);
    this.addSql('lock table "atm" in access exclusive mode');
  }
}

class RecordSessionLimits extends Migration {
  override up(): void {
    this.addSql(`create table "${MIGRATED_TABLE}" as ${selectSessionLimits}`);
  }
}

const deferred = () => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((onResolve) => {
    resolve = onResolve;
  });
  return { promise, resolve };
};

const failureOf = async (work: () => Promise<unknown>): Promise<{ error: unknown; elapsedMs: number }> => {
  const startedAt = performance.now();
  try {
    await work();
  } catch (error) {
    return { error, elapsedMs: performance.now() - startedAt };
  }
  throw new Error(`the work succeeded after ${performance.now() - startedAt} ms`);
};

const expectAbout = (elapsedMs: number, limitMs: number): void => {
  expect(elapsedMs).toBeGreaterThan(limitMs - earlyToleranceMs);
  expect(elapsedMs).toBeLessThan(limitMs + lateToleranceMs);
};

describe('Database limits against PostgreSQL', () => {
  let module: TestingModule;
  let config: ConfigService<AtmEnv, true>;
  let orm: MikroORM;
  let repository: AtmRepository;
  let takeMoney: TakeMoneyHandler;
  let atmService: AtmService;
  let unlimited: MikroORM;
  const cleanups: (() => Promise<unknown>)[] = [];

  const inRequest = <T>(work: () => Promise<T>): Promise<T> => RequestContext.create(orm.em, work);

  const anAtmWith = async (money: Money): Promise<Id> => {
    const atm = new AtmFactory().create(Id.generate(), 1);
    atm.loadMoney(money);
    await inRequest(async () => repository.save(atm));
    return atm.id;
  };

  const moneyOf = async (id: Id): Promise<Money> => {
    const atm = await inRequest(async () => repository.findOne(id));
    assert(atm, 'the atm should exist');
    return atm.moneyInside;
  };

  const stagedEventTypes = async (): Promise<string[]> =>
    (await orm.em.fork().find(OutboxEntity, {}, { orderBy: { position: 'asc' } })).map(({ eventType }) => eventType);

  const receipts = (): Promise<number> => orm.em.fork().count(MoneyLoadEntity);

  const holdTransaction = async (em: EntityManager, sql: string): Promise<() => Promise<void>> => {
    const reached = deferred();
    const released = deferred();
    const fork = em.fork();
    fork.setSessionContext({ variables: { transaction_timeout: 0 } });
    const done = fork.transactional(async (tx) => {
      await tx.execute(sql);
      reached.resolve();
      await released.promise;
    });
    const release = async (): Promise<void> => {
      released.resolve();
      await Promise.allSettled([done]);
    };
    cleanups.push(release);
    await Promise.race([reached.promise, done]);
    return release;
  };

  const ormWith = async (migration: Constructor<Migration>) => {
    const migrating = await MikroORM.init({
      ...module.get(MikroOrmConfig).createMikroOrmOptions(),
      pool: { max: MIGRATION_POOL_SIZE },
      migrations: { migrationsList: [migration], tableName: MIGRATIONS_TABLE, snapshot: false, silent: true },
    });
    cleanups.push(() => migrating.close());
    return migrating;
  };

  const outcomeOf = async ({ migrator }: Pick<MikroORM, 'migrator'>) => {
    const executed = await migrator.getExecuted();
    const [table] = await unlimited.em
      .fork()
      .execute(`select to_regclass('${MIGRATED_TABLE}') is not null as "applied"`);
    return { recorded: executed.map(({ name }) => name), ...table };
  };

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot(atmEnv), LoggerModule, DatabaseModule],
      providers: [TakeMoneyHandler, AtmService],
    }).compile();
    config = module.get(ConfigService);
    unlimited = await MikroORM.init({ ...defaultConfig(config), discovery: { warnWhenNoEntities: false } });
    await unlimited.schema.ensureDatabase();
    await module.init();
    orm = module.get(MikroORM);
    repository = module.get<AtmRepository>(AtmRepository);
    takeMoney = module.get(TakeMoneyHandler);
    atmService = module.get(AtmService);
  });

  beforeEach(async () => {
    await orm.schema.clear();
  });

  afterEach(async () => {
    for (const cleanup of cleanups.splice(0).reverse()) {
      await cleanup();
    }
    await unlimited.em.fork().execute(`drop table if exists "${MIGRATIONS_TABLE}", "${MIGRATED_TABLE}"`);
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await module.close();
    await unlimited.close();
    vi.unstubAllEnvs();
  });

  it('should give up on a locked atm after the lock limit, change nothing and work once the lock is released', async () => {
    const id = await anAtmWith(new Money(0, 0, 0, 10, 0, 0));
    const release = await holdTransaction(unlimited.em, `select 1 from "atm" where "id" = '${id.value}' for update`);

    const { error, elapsedMs } = await failureOf(() => takeMoney.execute(new TakeMoneyCommand(id, new Currency(1))));

    expect(error).toMatchObject({ code: LOCK_NOT_AVAILABLE });
    expectAbout(elapsedMs, lockTimeoutMs);
    await expect(moneyOf(id)).resolves.toEqual(new Money(0, 0, 0, 10, 0, 0));
    await expect(stagedEventTypes()).resolves.toEqual([EventType.AtmCreated, EventType.MoneyLoaded]);

    await release();
    await takeMoney.execute(new TakeMoneyCommand(id, new Currency(1)));

    await expect(moneyOf(id)).resolves.toEqual(new Money(0, 0, 0, 9, 0, 0));
  });

  it('should cancel a statement that runs longer than the statement limit', async () => {
    const { error, elapsedMs } = await failureOf(() => orm.em.fork().execute(pause(5_000)));

    expect(error).toMatchObject({ code: QUERY_CANCELED });
    expectAbout(elapsedMs, statementTimeoutMs);
  });

  it.each([
    {
      reason: 'waits for something else',
      overrun: () => sleep(overrunMs),
    },
    {
      reason: 'runs many short statements',
      overrun: async () => {
        for (const sql of shortPauses) {
          await orm.em.execute(sql);
        }
      },
    },
  ])(
    'should cut a transaction that $reason past the transaction limit, write nothing and keep working',
    async ({ overrun }) => {
      const id = await anAtmWith(new Money(0, 0, 0, 10, 0, 0));
      const operationId = Id.generate();
      const save = repository.save.bind(repository);
      vi.spyOn(repository, 'save').mockImplementationOnce(async (atm) => {
        await save(atm);
        await overrun();
      });

      const { error, elapsedMs } = await failureOf(() => atmService.loadMoney(id, Money.FiveDollar, operationId));

      expect(error).toMatchObject({ message: expect.stringMatching(TRANSACTION_CUT) });
      expectAbout(elapsedMs, transactionTimeoutMs);
      await expect(moneyOf(id)).resolves.toEqual(new Money(0, 0, 0, 10, 0, 0));
      await expect(stagedEventTypes()).resolves.toEqual([EventType.AtmCreated, EventType.MoneyLoaded]);
      await expect(receipts()).resolves.toBe(0);

      await atmService.loadMoney(id, Money.FiveDollar, operationId);

      await expect(moneyOf(id)).resolves.toEqual(new Money(0, 0, 0, 10, 1, 0));
      await expect(receipts()).resolves.toBe(1);
    },
  );

  it('should give up on a connection after the pool limit while all are busy, and work once they are free', async () => {
    const id = await anAtmWith(new Money(0, 0, 0, 10, 0, 0));
    const releases: (() => Promise<void>)[] = [];
    while (releases.length < APP_POOL_SIZE) {
      releases.push(await holdTransaction(orm.em, 'select 1'));
    }

    const { error, elapsedMs } = await failureOf(() => takeMoney.execute(new TakeMoneyCommand(id, new Currency(1))));

    expect(error).toMatchObject({ message: 'timeout exceeded when trying to connect' });
    expectAbout(elapsedMs, poolTimeoutMs);

    await Promise.all(releases.map((release) => release()));
    await takeMoney.execute(new TakeMoneyCommand(id, new Currency(1)));

    await expect(moneyOf(id)).resolves.toEqual(new Money(0, 0, 0, 9, 0, 0));
  });

  describe('migrations', () => {
    it.each([
      { content: 'one long statement', migration: LongStatement, failure: /due to statement timeout/ },
      { content: 'many short statements', migration: ShortStatements, failure: TRANSACTION_CUT },
    ])('should apply and record a migration of $content that plain up() cuts', async ({ migration, failure }) => {
      const migrating = await ormWith(migration);

      await expect(migrating.migrator.up()).rejects.toThrow(failure);
      await expect(outcomeOf(migrating)).resolves.toEqual({ recorded: [], applied: false });

      await runMigrations(migrating);

      await expect(outcomeOf(migrating)).resolves.toEqual({ recorded: [migration.name], applied: true });
    });

    it('should give up on a locked table after the lock limit, apply nothing and finish on the next run', async () => {
      const migrating = await ormWith(TableLock);
      const release = await holdTransaction(unlimited.em, 'select 1 from "atm"');

      const { error, elapsedMs } = await failureOf(() => runMigrations(migrating));

      expect(error).toMatchObject({ code: LOCK_NOT_AVAILABLE });
      expectAbout(elapsedMs, lockTimeoutMs);
      await expect(outcomeOf(migrating)).resolves.toEqual({ recorded: [], applied: false });

      await release();
      await runMigrations(migrating);

      await expect(outcomeOf(migrating)).resolves.toEqual({ recorded: [TableLock.name], applied: true });
    });

    it('should give the pooled connections their limits back after the migrations', async () => {
      const migrating = await ormWith(RecordSessionLimits);
      const limits = {
        lock_timeout: lockTimeoutMs,
        statement_timeout: statementTimeoutMs,
        transaction_timeout: transactionTimeoutMs,
      };

      await runMigrations(migrating);

      const [during] = await migrating.em.fork().execute(`select * from "${MIGRATED_TABLE}"`);
      const after = await Promise.all(
        Array.from({ length: MIGRATION_POOL_SIZE }, () => migrating.em.fork().execute(selectSessionLimits)),
      );
      expect(during).toMatchObject({ limits: { ...limits, statement_timeout: 0, transaction_timeout: 0 } });
      expect(after).toContainEqual([{ ...during, limits }]);
      expect(after.flat().map((connection) => connection.limits)).toEqual([limits, limits]);
    });
  });
});
