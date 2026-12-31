import { MikroORM, RequestContext } from '@mikro-orm/core';
import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@vending-machines/config';
import { EventType } from '@vending-machines/events';
import { OutboxEntity } from '@vending-machines/events/outbox';
import { LoggerModule } from '@vending-machines/logger';
import { Id, Money } from '@vending-machines/shared';
import { EntityNotFoundException } from '@vending-machines/shared/application';
import Currency from 'currency.js';
import { setTimeout as sleep } from 'node:timers/promises';
import { AtmService } from '../../application/atm.service';
import { CreateAtmCommand } from '../../application/commands/create-atm.command';
import { CreateAtmHandler } from '../../application/commands/create-atm.handler';
import { DeleteAtmCommand } from '../../application/commands/delete-atm.command';
import { DeleteAtmHandler } from '../../application/commands/delete-atm.handler';
import { TakeMoneyCommand } from '../../application/commands/take-money.command';
import { TakeMoneyHandler } from '../../application/commands/take-money.handler';
import { MoneyLoads } from '../../application/ports/money-loads';
import { GetAtmHandler } from '../../application/queries/get-atm.handler';
import { GetAtmQuery } from '../../application/queries/get-atm.query';
import { atmEnv } from '../../config/atm.env';
import { AtmFactory } from '../../domain/atm.factory';
import { AtmRepository } from '../../domain/atm.repository';
import AtmCreationEntity from '../../infrastructure/persistence/atm-creation.entity';
import AtmEntity from '../../infrastructure/persistence/atm.entity';
import { DatabaseModule } from '../../infrastructure/persistence/database.module';
import MoneyLoadEntity from '../../infrastructure/persistence/money-load.entity';

const deferred = () => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((onResolve) => {
    resolve = onResolve;
  });
  return { promise, resolve };
};

describe('ATM commands against PostgreSQL', () => {
  let module: TestingModule;
  let orm: MikroORM;
  let repository: AtmRepository;
  let createAtm: CreateAtmHandler;
  let takeMoney: TakeMoneyHandler;
  let deleteAtm: DeleteAtmHandler;
  let atmService: AtmService;
  let getAtm: GetAtmHandler;
  let moneyLoads: MoneyLoads;
  const releases: (() => void)[] = [];

  const inRequest = <T>(work: () => Promise<T>): Promise<T> => RequestContext.create(orm.em, work);

  const anAtmWith = async (money: Money): Promise<Id> => {
    const atm = new AtmFactory().create();
    atm.loadMoney(money);
    await inRequest(async () => repository.save(atm));
    return atm.id;
  };

  const moneyOf = async (id: Id): Promise<Money> => {
    const atm = await inRequest(async () => repository.findOne(id));
    assert(atm, 'the atm should exist');
    return atm.moneyInside;
  };

  const atmExists = async (id: Id): Promise<boolean> => (await orm.em.fork().count(AtmEntity, { id: id.value })) > 0;

  const stagedEventTypes = async (): Promise<string[]> =>
    (await orm.em.fork().find(OutboxEntity, {}, { orderBy: { position: 'asc' } })).map(({ eventType }) => eventType);

  const receipts = async (): Promise<Record<string, string>> =>
    Object.fromEntries(
      (await orm.em.fork().find(MoneyLoadEntity, {})).map(({ operationId, atmId }) => [operationId, atmId]),
    );

  const lockWaiters = async (): Promise<number> => {
    const row: unknown = await orm.em
      .getConnection()
      .execute(
        "select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'",
        [],
        'get',
      );
    assert(
      typeof row === 'object' && row !== null && 'waiting' in row && typeof row.waiting === 'number',
      'pg_stat_activity should return the number of lock waiters',
    );
    return row.waiting;
  };

  const waitUntilBlocked = async (command: Promise<unknown>): Promise<void> => {
    await Promise.race([
      vi.waitFor(async () => expect(await lockWaiters()).toBe(1), { timeout: 10_000, interval: 50 }),
      command.then(() => {
        throw new Error('the command finished without waiting for the lock');
      }),
    ]);
  };

  const holdOpenAfter = async <T>(method: 'save' | 'delete', command: () => Promise<T>) => {
    const reached = deferred();
    const release = deferred();
    releases.push(release.resolve);
    const original = repository[method].bind(repository);
    vi.spyOn(repository, method).mockImplementationOnce(async (atm) => {
      await original(atm);
      reached.resolve();
      await release.promise;
    });
    const done = command();
    await Promise.race([reached.promise, done]);
    return { done, release: release.resolve };
  };

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot(atmEnv), LoggerModule, DatabaseModule],
      providers: [CreateAtmHandler, TakeMoneyHandler, DeleteAtmHandler, AtmFactory, AtmService, GetAtmHandler],
    }).compile();
    await module.init();
    orm = module.get(MikroORM);
    repository = module.get<AtmRepository>(AtmRepository);
    createAtm = module.get(CreateAtmHandler);
    takeMoney = module.get(TakeMoneyHandler);
    deleteAtm = module.get(DeleteAtmHandler);
    atmService = module.get(AtmService);
    getAtm = module.get(GetAtmHandler);
    moneyLoads = module.get<MoneyLoads>(MoneyLoads);
  });

  beforeEach(async () => {
    await orm.schema.clear();
  });

  afterEach(() => {
    for (const release of releases.splice(0)) {
      release();
    }
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await module.close();
  });

  describe.each([
    { context: 'without a request context', run: <T>(work: () => Promise<T>): Promise<T> => work() },
    { context: 'inside a request context', run: <T>(work: () => Promise<T>): Promise<T> => inRequest(work) },
  ])('$context', ({ run }) => {
    it('should take money from the atm', async () => {
      const id = await anAtmWith(new Money(0, 0, 0, 10, 0, 0));

      await run(() => takeMoney.execute(new TakeMoneyCommand(id, new Currency(1))));

      await expect(moneyOf(id)).resolves.toEqual(new Money(0, 0, 0, 9, 0, 0));
      await expect(stagedEventTypes()).resolves.toEqual([
        EventType.AtmCreated,
        EventType.MoneyLoaded,
        EventType.BalanceChanged,
      ]);
    });

    it('should load money into the atm and record the operation', async () => {
      const id = await anAtmWith(new Money(0, 0, 0, 10, 0, 0));
      const operationId = Id.generate();

      await run(() => atmService.loadMoney(id, Money.FiveDollar, operationId));

      await expect(moneyOf(id)).resolves.toEqual(new Money(0, 0, 0, 10, 1, 0));
      await expect(stagedEventTypes()).resolves.toEqual([
        EventType.AtmCreated,
        EventType.MoneyLoaded,
        EventType.MoneyLoaded,
      ]);
      await expect(receipts()).resolves.toEqual({ [operationId.value]: id.value });
    });

    it('should delete the atm', async () => {
      const id = await anAtmWith(Money.Dollar);

      await run(() => deleteAtm.execute(new DeleteAtmCommand(id)));

      await expect(atmExists(id)).resolves.toBe(false);
      await expect(stagedEventTypes()).resolves.toEqual([
        EventType.AtmCreated,
        EventType.MoneyLoaded,
        EventType.AtmDeleted,
      ]);
    });
  });

  it('should refuse to lock an atm outside a transaction', async () => {
    const id = await anAtmWith(Money.Dollar);

    await expect(inRequest(async () => repository.findOne(id, { lock: true }))).rejects.toThrow(
      'An open transaction is required for this operation',
    );
  });

  it('should create one atm when an operation is repeated and leave it as it is', async () => {
    const operationId = Id.generate();
    const id = await createAtm.execute(new CreateAtmCommand(operationId));
    await takeMoney.execute(new TakeMoneyCommand(id, new Currency(1)));

    await expect(createAtm.execute(new CreateAtmCommand(operationId))).resolves.toEqual(id);

    await expect(moneyOf(id)).resolves.toEqual(new Money(100, 100, 100, 99, 100, 100));
    await expect(orm.em.fork().count(AtmEntity)).resolves.toBe(1);
    await expect(stagedEventTypes()).resolves.toEqual([
      EventType.AtmCreated,
      EventType.MoneyLoaded,
      EventType.BalanceChanged,
    ]);
  });

  it('should create one atm when an operation arrives twice at the same time', async () => {
    const operationId = Id.generate();
    const first = await holdOpenAfter('save', () => createAtm.execute(new CreateAtmCommand(operationId)));

    const second = createAtm.execute(new CreateAtmCommand(operationId));
    await waitUntilBlocked(second);
    first.release();

    const id = await first.done;
    await expect(second).resolves.toEqual(id);
    await expect(moneyOf(id)).resolves.toEqual(new Money(100, 100, 100, 100, 100, 100));
    await expect(orm.em.fork().count(AtmEntity)).resolves.toBe(1);
    await expect(stagedEventTypes()).resolves.toEqual([EventType.AtmCreated, EventType.MoneyLoaded]);
  });

  it('should forget the operation that created an atm when the atm is deleted', async () => {
    const id = await createAtm.execute(new CreateAtmCommand(Id.generate()));

    await deleteAtm.execute(new DeleteAtmCommand(id));

    await expect(orm.em.fork().count(AtmCreationEntity)).resolves.toBe(0);
  });

  it('should make a take-money wait while another one holds the atm, then apply both', async () => {
    const id = await anAtmWith(new Money(0, 0, 0, 10, 0, 0));
    const first = await holdOpenAfter('save', () => takeMoney.execute(new TakeMoneyCommand(id, new Currency(1))));

    const second = takeMoney.execute(new TakeMoneyCommand(id, new Currency(1)));
    await waitUntilBlocked(second);
    first.release();
    await Promise.all([first.done, second]);

    await expect(moneyOf(id)).resolves.toEqual(new Money(0, 0, 0, 8, 0, 0));
    await expect(stagedEventTypes()).resolves.toEqual([
      EventType.AtmCreated,
      EventType.MoneyLoaded,
      EventType.BalanceChanged,
      EventType.BalanceChanged,
    ]);
  });

  it('should make a load-money wait while a take-money holds the atm, then apply both', async () => {
    const id = await anAtmWith(new Money(0, 0, 0, 10, 0, 0));
    const first = await holdOpenAfter('save', () => takeMoney.execute(new TakeMoneyCommand(id, new Currency(1))));

    const second = atmService.loadMoney(id, new Money(0, 0, 0, 2, 0, 0), Id.generate());
    await waitUntilBlocked(second);
    first.release();
    await Promise.all([first.done, second]);

    await expect(moneyOf(id)).resolves.toEqual(new Money(0, 0, 0, 11, 0, 0));
  });

  it('should answer queries at once with the committed state while a command holds the atm', async () => {
    const id = await anAtmWith(new Money(0, 0, 0, 10, 0, 0));
    const first = await holdOpenAfter('save', () => takeMoney.execute(new TakeMoneyCommand(id, new Currency(1))));

    const answer = await Promise.race([
      inRequest(async () => getAtm.execute(new GetAtmQuery(id))),
      sleep(1_000, 'no answer within 1 s'),
    ]);
    const found = await Promise.race([
      inRequest(async () => repository.findOne(id)),
      sleep(1_000, 'no answer within 1 s'),
    ]);
    first.release();
    await first.done;

    expect(answer).toMatchObject({ id, moneyInside: new Money(0, 0, 0, 10, 0, 0), moneyCharged: new Currency(0) });
    expect(found).toMatchObject({ moneyInside: new Money(0, 0, 0, 10, 0, 0) });
  });

  it('should stage one atm.deleted event when two deletes of an atm run at the same time', async () => {
    const id = await anAtmWith(Money.Dollar);
    const first = await holdOpenAfter('delete', () => deleteAtm.execute(new DeleteAtmCommand(id)));

    const second = deleteAtm.execute(new DeleteAtmCommand(id));
    await waitUntilBlocked(second);
    first.release();
    await Promise.all([first.done, second]);

    await expect(atmExists(id)).resolves.toBe(false);
    await expect(stagedEventTypes()).resolves.toEqual([
      EventType.AtmCreated,
      EventType.MoneyLoaded,
      EventType.AtmDeleted,
    ]);
  });

  it('should make a take-money wait while a delete holds the atm, then refuse it and stage nothing', async () => {
    const id = await anAtmWith(Money.Dollar);
    const first = await holdOpenAfter('delete', () => deleteAtm.execute(new DeleteAtmCommand(id)));

    const second = takeMoney.execute(new TakeMoneyCommand(id, new Currency(1)));
    await waitUntilBlocked(second);
    first.release();

    await expect(Promise.allSettled([first.done, second])).resolves.toEqual([
      { status: 'fulfilled', value: undefined },
      { status: 'rejected', reason: expect.any(EntityNotFoundException) },
    ]);
    await expect(stagedEventTypes()).resolves.toEqual([
      EventType.AtmCreated,
      EventType.MoneyLoaded,
      EventType.AtmDeleted,
    ]);
  });

  it('should answer the query that follows a command in the same request with the committed state', async () => {
    const id = await anAtmWith(new Money(0, 0, 0, 10, 0, 0));

    const answer = await inRequest(async () => {
      await takeMoney.execute(new TakeMoneyCommand(id, new Currency(1)));
      return getAtm.execute(new GetAtmQuery(id));
    });

    expect(answer).toMatchObject({ id, moneyInside: new Money(0, 0, 0, 9, 0, 0), moneyCharged: new Currency(1.01) });
    await expect(moneyOf(id)).resolves.toEqual(new Money(0, 0, 0, 9, 0, 0));
  });

  it('should apply every take-money when ten of them hit one atm at the same time', async () => {
    const id = await anAtmWith(new Money(0, 0, 0, 20, 0, 0));
    const findOne = repository.findOne.bind(repository);
    vi.spyOn(repository, 'findOne').mockImplementation(async (atmId, options) => {
      const atm = await findOne(atmId, options);
      await sleep(50);
      return atm;
    });

    await Promise.all(Array.from({ length: 10 }, () => takeMoney.execute(new TakeMoneyCommand(id, new Currency(1)))));

    await expect(moneyOf(id)).resolves.toEqual(new Money(0, 0, 0, 10, 0, 0));
    expect((await stagedEventTypes()).filter((eventType) => eventType === EventType.BalanceChanged)).toHaveLength(10);
  });

  describe('loading money once per operation', () => {
    it('should load the money once when the same operation arrives twice in a row', async () => {
      const id = await anAtmWith(new Money(0, 0, 0, 10, 0, 0));
      const operationId = Id.generate();

      await atmService.loadMoney(id, Money.FiveDollar, operationId);
      await atmService.loadMoney(id, Money.FiveDollar, operationId);

      await expect(moneyOf(id)).resolves.toEqual(new Money(0, 0, 0, 10, 1, 0));
      await expect(stagedEventTypes()).resolves.toEqual([
        EventType.AtmCreated,
        EventType.MoneyLoaded,
        EventType.MoneyLoaded,
      ]);
      await expect(receipts()).resolves.toEqual({ [operationId.value]: id.value });
    });

    it('should make a repeat of an operation in progress wait for the atm, then load nothing', async () => {
      const id = await anAtmWith(new Money(0, 0, 0, 10, 0, 0));
      const operationId = Id.generate();
      const exists = vi.spyOn(moneyLoads, 'exists');
      const tryRecord = vi.spyOn(moneyLoads, 'tryRecord');
      const first = await holdOpenAfter('save', () => atmService.loadMoney(id, Money.FiveDollar, operationId));

      const second = atmService.loadMoney(id, Money.FiveDollar, operationId);
      await waitUntilBlocked(second);
      expect(tryRecord).toHaveBeenCalledOnce();
      first.release();
      await Promise.all([first.done, second]);

      expect(exists.mock.settledResults).toEqual([
        { type: 'fulfilled', value: false },
        { type: 'fulfilled', value: false },
      ]);
      expect(tryRecord.mock.settledResults).toEqual([
        { type: 'fulfilled', value: true },
        { type: 'fulfilled', value: false },
      ]);
      await expect(moneyOf(id)).resolves.toEqual(new Money(0, 0, 0, 10, 1, 0));
      await expect(stagedEventTypes()).resolves.toEqual([
        EventType.AtmCreated,
        EventType.MoneyLoaded,
        EventType.MoneyLoaded,
      ]);
      await expect(receipts()).resolves.toEqual({ [operationId.value]: id.value });
    });

    it('should make a waiting repeat load the money when the operation in progress fails', async () => {
      const id = await anAtmWith(new Money(0, 0, 0, 10, 0, 0));
      const operationId = Id.generate();
      const reached = deferred();
      const release = deferred();
      releases.push(release.resolve);
      const save = repository.save.bind(repository);
      vi.spyOn(repository, 'save').mockImplementationOnce(async (atm) => {
        await save(atm);
        reached.resolve();
        await release.promise;
        throw new Error('connection lost');
      });
      const first = atmService.loadMoney(id, Money.FiveDollar, operationId);
      await Promise.race([reached.promise, first]);

      const second = atmService.loadMoney(id, Money.FiveDollar, operationId);
      await waitUntilBlocked(second);
      release.resolve();

      await expect(first).rejects.toThrow('connection lost');
      await second;
      await expect(moneyOf(id)).resolves.toEqual(new Money(0, 0, 0, 10, 1, 0));
      await expect(stagedEventTypes()).resolves.toEqual([
        EventType.AtmCreated,
        EventType.MoneyLoaded,
        EventType.MoneyLoaded,
      ]);
      await expect(receipts()).resolves.toEqual({ [operationId.value]: id.value });
    });

    it('should load the money of two different operations', async () => {
      const id = await anAtmWith(new Money(0, 0, 0, 10, 0, 0));
      const firstOperation = Id.generate();
      const secondOperation = Id.generate();

      await atmService.loadMoney(id, Money.FiveDollar, firstOperation);
      await atmService.loadMoney(id, Money.FiveDollar, secondOperation);

      await expect(moneyOf(id)).resolves.toEqual(new Money(0, 0, 0, 10, 2, 0));
      await expect(stagedEventTypes()).resolves.toEqual([
        EventType.AtmCreated,
        EventType.MoneyLoaded,
        EventType.MoneyLoaded,
        EventType.MoneyLoaded,
      ]);
      await expect(receipts()).resolves.toEqual({
        [firstOperation.value]: id.value,
        [secondOperation.value]: id.value,
      });
    });

    it('should make another operation wait while one is loading the atm, then load both', async () => {
      const id = await anAtmWith(new Money(0, 0, 0, 10, 0, 0));
      const firstOperation = Id.generate();
      const secondOperation = Id.generate();
      const first = await holdOpenAfter('save', () => atmService.loadMoney(id, Money.FiveDollar, firstOperation));

      const second = atmService.loadMoney(id, Money.FiveDollar, secondOperation);
      await waitUntilBlocked(second);
      first.release();
      await Promise.all([first.done, second]);

      await expect(moneyOf(id)).resolves.toEqual(new Money(0, 0, 0, 10, 2, 0));
      await expect(receipts()).resolves.toEqual({
        [firstOperation.value]: id.value,
        [secondOperation.value]: id.value,
      });
    });

    it('should roll the receipt back with the money when the save fails, so that a retry loads the money', async () => {
      const id = await anAtmWith(new Money(0, 0, 0, 10, 0, 0));
      const operationId = Id.generate();
      const save = repository.save.bind(repository);
      vi.spyOn(repository, 'save').mockImplementationOnce(async (atm) => {
        await save(atm);
        throw new Error('connection lost');
      });

      await expect(atmService.loadMoney(id, Money.FiveDollar, operationId)).rejects.toThrow('connection lost');

      await expect(receipts()).resolves.toEqual({});
      await expect(moneyOf(id)).resolves.toEqual(new Money(0, 0, 0, 10, 0, 0));
      await expect(stagedEventTypes()).resolves.toEqual([EventType.AtmCreated, EventType.MoneyLoaded]);

      await atmService.loadMoney(id, Money.FiveDollar, operationId);

      await expect(moneyOf(id)).resolves.toEqual(new Money(0, 0, 0, 10, 1, 0));
      await expect(stagedEventTypes()).resolves.toEqual([
        EventType.AtmCreated,
        EventType.MoneyLoaded,
        EventType.MoneyLoaded,
      ]);
      await expect(receipts()).resolves.toEqual({ [operationId.value]: id.value });
    });

    it('should delete the receipts of a deleted atm and keep those of another one', async () => {
      const id = await anAtmWith(new Money(0, 0, 0, 10, 0, 0));
      const otherId = await anAtmWith(new Money(0, 0, 0, 10, 0, 0));
      const otherOperationId = Id.generate();
      await atmService.loadMoney(id, Money.FiveDollar, Id.generate());
      await atmService.loadMoney(id, Money.FiveDollar, Id.generate());
      await atmService.loadMoney(otherId, Money.FiveDollar, otherOperationId);

      await deleteAtm.execute(new DeleteAtmCommand(id));

      await expect(atmExists(id)).resolves.toBe(false);
      await expect(receipts()).resolves.toEqual({ [otherOperationId.value]: otherId.value });
    });

    it('should refuse a repeat of an operation whose atm was deleted since, and record nothing', async () => {
      const id = await anAtmWith(new Money(0, 0, 0, 10, 0, 0));
      const operationId = Id.generate();
      await atmService.loadMoney(id, Money.FiveDollar, operationId);
      await deleteAtm.execute(new DeleteAtmCommand(id));

      await expect(atmService.loadMoney(id, Money.FiveDollar, operationId)).rejects.toThrow(
        new EntityNotFoundException(`Atm with id ${id.value} not found`),
      );

      await expect(atmExists(id)).resolves.toBe(false);
      await expect(receipts()).resolves.toEqual({});
      await expect(stagedEventTypes()).resolves.toEqual([
        EventType.AtmCreated,
        EventType.MoneyLoaded,
        EventType.MoneyLoaded,
        EventType.AtmDeleted,
      ]);
    });

    it('should refuse an unknown atm and record nothing, so that a repeat is refused too', async () => {
      const id = Id.generate();
      const operationId = Id.generate();

      await expect(atmService.loadMoney(id, Money.FiveDollar, operationId)).rejects.toThrow(EntityNotFoundException);
      await expect(receipts()).resolves.toEqual({});
      await expect(atmService.loadMoney(id, Money.FiveDollar, operationId)).rejects.toThrow(EntityNotFoundException);
      await expect(receipts()).resolves.toEqual({});
    });
  });
});
