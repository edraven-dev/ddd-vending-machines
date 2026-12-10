import { MikroORM, RequestContext } from '@mikro-orm/core';
import { NotFoundException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { EventType } from '@vending-machines/events';
import { OutboxEntity } from '@vending-machines/events/outbox';
import { Id, Money, MoneyDto } from '@vending-machines/shared';
import Currency from 'currency.js';
import { setTimeout as sleep } from 'node:timers/promises';
import { AtmFactory } from '../../app/atm/atm.factory';
import { AtmRepository } from '../../app/atm/atm.repository.interface';
import { AtmService } from '../../app/atm/atm.service';
import { DeleteAtmHandler } from '../../app/atm/commands/handlers/delete-atm.handler';
import { TakeMoneyHandler } from '../../app/atm/commands/handlers/take-money.handler';
import { DeleteAtmCommand } from '../../app/atm/commands/impl/delete-atm.command';
import { TakeMoneyCommand } from '../../app/atm/commands/impl/take-money.command';
import { AtmDto } from '../../app/atm/dto/atm.dto';
import { GetAtmHandler } from '../../app/atm/queries/handlers/get-atm.handler';
import { GetAtmQuery } from '../../app/atm/queries/impl/get-atm.query';
import AtmEntity from '../../app/database/atm/atm.entity';
import { DatabaseModule } from '../../app/database/database.module';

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
  let takeMoney: TakeMoneyHandler;
  let deleteAtm: DeleteAtmHandler;
  let atmService: AtmService;
  let getAtm: GetAtmHandler;
  const releases: (() => void)[] = [];

  const inRequest = <T>(work: () => Promise<T>): Promise<T> => RequestContext.create(orm.em, work);

  const anAtmWith = async (money: Money): Promise<Id> => {
    const atm = new AtmFactory().create(Id.generate());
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

  const waitUntilBlocked = async (command: Promise<void>): Promise<void> => {
    await Promise.race([
      vi.waitFor(async () => expect(await lockWaiters()).toBe(1), { timeout: 10_000, interval: 50 }),
      command.then(() => {
        throw new Error('the command finished without waiting for the lock');
      }),
    ]);
  };

  const holdOpenAfter = async (method: 'save' | 'delete', command: () => Promise<void>) => {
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
      imports: [DatabaseModule],
      providers: [TakeMoneyHandler, DeleteAtmHandler, AtmService, GetAtmHandler],
    }).compile();
    await module.init();
    orm = module.get(MikroORM);
    repository = module.get<AtmRepository>(AtmRepository);
    takeMoney = module.get(TakeMoneyHandler);
    deleteAtm = module.get(DeleteAtmHandler);
    atmService = module.get(AtmService);
    getAtm = module.get(GetAtmHandler);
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

    it('should load money into the atm', async () => {
      const id = await anAtmWith(new Money(0, 0, 0, 10, 0, 0));

      await run(() => atmService.loadMoney(id, Money.FiveDollar));

      await expect(moneyOf(id)).resolves.toEqual(new Money(0, 0, 0, 10, 1, 0));
      await expect(stagedEventTypes()).resolves.toEqual([
        EventType.AtmCreated,
        EventType.MoneyLoaded,
        EventType.MoneyLoaded,
      ]);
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

    const second = atmService.loadMoney(id, new Money(0, 0, 0, 2, 0, 0));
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

    expect(answer).toEqual(new AtmDto(id.value, new MoneyDto(new Currency(10)), new MoneyDto(new Currency(0))));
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
      { status: 'rejected', reason: expect.any(NotFoundException) },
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

    expect(answer).toEqual(new AtmDto(id.value, new MoneyDto(new Currency(9)), new MoneyDto(new Currency(1.01))));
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
});
