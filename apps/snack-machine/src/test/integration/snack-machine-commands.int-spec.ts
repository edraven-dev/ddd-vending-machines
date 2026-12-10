import { MikroORM, RequestContext } from '@mikro-orm/core';
import { Logger, NotFoundException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { EventType } from '@vending-machines/events';
import { OutboxEntity } from '@vending-machines/events/outbox';
import { Id, InvalidOperationException, Money } from '@vending-machines/shared';
import Currency from 'currency.js';
import { DatabaseModule } from '../../app/database/database.module';
import SnackMachineEntity from '../../app/database/snack-machine/snack-machine.entity';
import SnackEntity from '../../app/database/snack/snack.entity';
import { BuySnackHandler } from '../../app/snack-machine/commands/handlers/buy-snack.handler';
import { DeleteSnackMachineHandler } from '../../app/snack-machine/commands/handlers/delete-snack-machine.handler';
import { InsertMoneyHandler } from '../../app/snack-machine/commands/handlers/insert-money.handler';
import { LoadSnacksHandler } from '../../app/snack-machine/commands/handlers/load-snacks.handler';
import { ReturnMoneyHandler } from '../../app/snack-machine/commands/handlers/return-money.handler';
import { BuySnackCommand } from '../../app/snack-machine/commands/impl/buy-snack.command';
import { DeleteSnackMachineCommand } from '../../app/snack-machine/commands/impl/delete-snack-machine.command';
import { InsertMoneyCommand } from '../../app/snack-machine/commands/impl/insert-money.command';
import { LoadSnacksCommand } from '../../app/snack-machine/commands/impl/load-snacks.command';
import { ReturnMoneyCommand } from '../../app/snack-machine/commands/impl/return-money.command';
import { GetMoneyInMachineHandler } from '../../app/snack-machine/queries/handlers/get-money-in-machine.handler';
import { GetSnackMachineHandler } from '../../app/snack-machine/queries/handlers/get-snack-machine.handler';
import { GetMoneyInMachineQuery } from '../../app/snack-machine/queries/impl/get-money-in-machine.query';
import { GetSnackMachineQuery } from '../../app/snack-machine/queries/impl/get-snack-machine.query';
import { SnackMachineFactory } from '../../app/snack-machine/snack-machine.factory';
import { SnackMachineRepository } from '../../app/snack-machine/snack-machine.repository.interface';
import { SnackMachineService } from '../../app/snack-machine/snack-machine.service';
import { SnackPile } from '../../app/snack-machine/snack-pile';
import { Snack } from '../../app/snack/snack';

interface Deferred {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
}

interface HeldCall {
  readonly reached: Promise<void>;
  readonly release: () => void;
}

const gumPosition = 3;

const deferred = (): Deferred => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((onResolve) => {
    resolve = onResolve;
  });
  return { promise, resolve };
};

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const settlesWithin = async (promise: Promise<unknown>, ms: number): Promise<boolean> => {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), ms);
  });
  try {
    return await Promise.race([promise.then(() => true), timeout]);
  } finally {
    clearTimeout(timer);
  }
};

describe('Snack machine commands against PostgreSQL', () => {
  let module: TestingModule;
  let orm: MikroORM;
  let repository: SnackMachineRepository;
  let buySnack: BuySnackHandler;
  let deleteSnackMachine: DeleteSnackMachineHandler;
  let insertMoney: InsertMoneyHandler;
  let loadSnacks: LoadSnacksHandler;
  let returnMoney: ReturnMoneyHandler;
  let snackMachineService: SnackMachineService;
  let getSnackMachine: GetSnackMachineHandler;
  let getMoneyInMachine: GetMoneyInMachineHandler;
  let releases: (() => void)[];
  let tracked: Promise<unknown>[];

  const inRequest = <T>(work: () => Promise<T>): Promise<T> => RequestContext.create(orm.em, work);

  const track = <T>(promise: Promise<T>): Promise<T> => {
    tracked.push(promise);
    promise.catch(() => undefined);
    return promise;
  };

  const holdNext = (method: 'save' | 'delete'): HeldCall => {
    const reached = deferred();
    const release = deferred();
    releases.push(release.resolve);
    const original = repository[method].bind(repository);
    vi.spyOn(repository, method).mockImplementationOnce(async (snackMachine) => {
      reached.resolve();
      await release.promise;
      await original(snackMachine);
    });
    return { reached: reached.promise, release: release.resolve };
  };

  const reachesTheHold = async (command: Promise<unknown>, held: HeldCall): Promise<void> => {
    await Promise.race([
      held.reached,
      command.then(() => {
        throw new Error('the command finished without reaching the held call');
      }),
    ]);
  };

  const lockWaiters = async (): Promise<number> => {
    const [row]: unknown[] = await orm.em
      .getConnection()
      .execute(
        `select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
      );
    assert(
      typeof row === 'object' && row !== null && 'waiting' in row && typeof row.waiting === 'number',
      'pg_stat_activity should count the backends waiting for a lock',
    );
    return row.waiting;
  };

  const waitsForTheLock = async (command: Promise<unknown>): Promise<void> => {
    let outcome: string | undefined;
    command.then(
      () => {
        outcome = 'it finished';
      },
      (error: unknown) => {
        outcome = `it failed with ${String(error)}`;
      },
    );
    await vi.waitUntil(
      async () => {
        if (outcome) {
          throw new Error(`the command did not wait for the lock: ${outcome}`);
        }
        return (await lockWaiters()) === 1;
      },
      { timeout: 10_000, interval: 20 },
    );
  };

  const aSnackMachine = async ({
    gumQuantity = 10,
    inserted = [],
  }: { gumQuantity?: number; inserted?: Money[] } = {}): Promise<Id> => {
    const snackMachine = new SnackMachineFactory().create(Id.generate());
    snackMachine.loadSnacks(1, new SnackPile(Snack.Chocolate, 10, new Currency('5.00')));
    snackMachine.loadSnacks(2, new SnackPile(Snack.Soda, 10, new Currency('2.50')));
    snackMachine.loadSnacks(gumPosition, new SnackPile(Snack.Gum, gumQuantity, new Currency('1.00')));
    snackMachine.loadMoney(new Money(10, 10, 10, 10, 10, 10));
    for (const money of inserted) {
      snackMachine.insertMoney(money);
    }
    await inRequest(async () => repository.save(snackMachine));
    await orm.em.fork().nativeDelete(OutboxEntity, {});
    return snackMachine.id;
  };

  const stateOf = async (id: Id) => {
    const snackMachine = await inRequest(async () => repository.findOne(id));
    assert(snackMachine, 'the snack machine should exist');
    return {
      moneyInside: snackMachine.moneyInside.toCoinsAndNotes(),
      moneyInTransaction: snackMachine.moneyInTransaction.value,
      quantities: snackMachine.slots.map(({ snackPile }) => snackPile.quantity),
    };
  };

  const snackMachinesWith = (id: Id): Promise<number> => orm.em.fork().count(SnackMachineEntity, { id: id.value });

  const stagedEvents = async (): Promise<string[]> =>
    (await orm.em.fork().find(OutboxEntity, {}, { orderBy: { position: 'asc' } })).map(({ eventType }) => eventType);

  beforeAll(async () => {
    vi.spyOn(Logger, 'log').mockImplementation(() => undefined);
    module = await Test.createTestingModule({
      imports: [DatabaseModule],
      providers: [
        BuySnackHandler,
        DeleteSnackMachineHandler,
        GetMoneyInMachineHandler,
        GetSnackMachineHandler,
        InsertMoneyHandler,
        LoadSnacksHandler,
        ReturnMoneyHandler,
        SnackMachineService,
      ],
    }).compile();
    await module.init();
    orm = module.get(MikroORM);
    repository = module.get<SnackMachineRepository>(SnackMachineRepository);
    buySnack = module.get(BuySnackHandler);
    deleteSnackMachine = module.get(DeleteSnackMachineHandler);
    insertMoney = module.get(InsertMoneyHandler);
    loadSnacks = module.get(LoadSnacksHandler);
    returnMoney = module.get(ReturnMoneyHandler);
    snackMachineService = module.get(SnackMachineService);
    getSnackMachine = module.get(GetSnackMachineHandler);
    getMoneyInMachine = module.get(GetMoneyInMachineHandler);
  });

  beforeEach(async () => {
    releases = [];
    tracked = [];
    await orm.schema.clear();
    await orm.em.fork().insertMany(
      SnackEntity,
      [Snack.Chocolate, Snack.Soda, Snack.Gum].map(({ id, name }) => ({ id: id.value, name })),
    );
  });

  afterEach(async () => {
    for (const release of releases) {
      release();
    }
    await Promise.allSettled(tracked);
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await module.close();
  });

  describe('while a command holds the lock of a snack machine', () => {
    it('should make a purchase wait for the money being inserted and then apply both', async () => {
      const id = await aSnackMachine();
      const held = holdNext('save');
      const inserting = track(insertMoney.execute(new InsertMoneyCommand(id, Money.Dollar)));
      await reachesTheHold(inserting, held);

      const buying = track(buySnack.execute(new BuySnackCommand(id, gumPosition)));
      await waitsForTheLock(buying);
      held.release();

      await expect(inserting).resolves.toBeUndefined();
      await expect(buying).resolves.toBeUndefined();
      await expect(stateOf(id)).resolves.toEqual({
        moneyInside: [10, 10, 10, 11, 10, 10],
        moneyInTransaction: 0,
        quantities: [10, 10, 9],
      });
      await expect(stagedEvents()).resolves.toEqual([EventType.MoneyInserted, EventType.SnackBought]);
    });

    it('should sell the last snack only once when two purchases with enough credit race for it', async () => {
      const id = await aSnackMachine({ gumQuantity: 1, inserted: [Money.FiveDollar] });
      const held = holdNext('save');
      const firstPurchase = track(buySnack.execute(new BuySnackCommand(id, gumPosition)));
      await reachesTheHold(firstPurchase, held);

      const secondPurchase = track(buySnack.execute(new BuySnackCommand(id, gumPosition)));
      await waitsForTheLock(secondPurchase);
      held.release();

      await expect(firstPurchase).resolves.toBeUndefined();
      await expect(secondPurchase).rejects.toBeInstanceOf(InvalidOperationException);
      await expect(secondPurchase).rejects.toThrow('The snack pile is empty');
      await expect(stateOf(id)).resolves.toEqual({
        moneyInside: [10, 10, 10, 6, 11, 10],
        moneyInTransaction: 0,
        quantities: [10, 10, 0],
      });
      await expect(stagedEvents()).resolves.toEqual([EventType.SnackBought]);
    });

    it('should keep the quantity of a slot exact when its snacks are loaded and bought at the same time', async () => {
      const id = await aSnackMachine({ inserted: [Money.Dollar] });
      const held = holdNext('save');
      const loading = track(loadSnacks.execute(new LoadSnacksCommand(id, gumPosition, 5)));
      await reachesTheHold(loading, held);

      const buying = track(buySnack.execute(new BuySnackCommand(id, gumPosition)));
      await waitsForTheLock(buying);
      held.release();

      await expect(loading).resolves.toBeUndefined();
      await expect(buying).resolves.toBeUndefined();
      await expect(stateOf(id)).resolves.toEqual({
        moneyInside: [10, 10, 10, 11, 10, 10],
        moneyInTransaction: 0,
        quantities: [10, 10, 14],
      });
      await expect(stagedEvents()).resolves.toEqual([EventType.SnacksLoaded, EventType.SnackBought]);
    });

    it('should lose no money when money is inserted while the money inside is unloaded', async () => {
      const id = await aSnackMachine();
      const held = holdNext('save');
      const unloading = track(snackMachineService.unloadMoney(id));
      await reachesTheHold(unloading, held);

      const inserting = track(insertMoney.execute(new InsertMoneyCommand(id, Money.Dollar)));
      await waitsForTheLock(inserting);
      held.release();

      await expect(unloading).resolves.toEqual({ money: [10, 10, 10, 10, 10, 10] });
      await expect(inserting).resolves.toBeUndefined();
      await expect(stateOf(id)).resolves.toEqual({
        moneyInside: [0, 0, 0, 1, 0, 0],
        moneyInTransaction: 1,
        quantities: [10, 10, 10],
      });
      await expect(stagedEvents()).resolves.toEqual([EventType.MoneyUnloaded, EventType.MoneyInserted]);
    });

    it('should make a return wait for the money being inserted and then return it', async () => {
      const id = await aSnackMachine();
      const held = holdNext('save');
      const inserting = track(insertMoney.execute(new InsertMoneyCommand(id, Money.Dollar)));
      await reachesTheHold(inserting, held);

      const returning = track(returnMoney.execute(new ReturnMoneyCommand(id)));
      await waitsForTheLock(returning);
      held.release();

      await expect(inserting).resolves.toBeUndefined();
      await expect(returning).resolves.toBeUndefined();
      await expect(stateOf(id)).resolves.toEqual({
        moneyInside: [10, 10, 10, 10, 10, 10],
        moneyInTransaction: 0,
        quantities: [10, 10, 10],
      });
      await expect(stagedEvents()).resolves.toEqual([EventType.MoneyInserted, EventType.MoneyReturned]);
    });

    it('should answer queries at once with the state from before the command', async () => {
      const id = await aSnackMachine();
      const held = holdNext('save');
      const inserting = track(insertMoney.execute(new InsertMoneyCommand(id, Money.Dollar)));
      await reachesTheHold(inserting, held);

      const snackMachine = track(inRequest(async () => getSnackMachine.execute(new GetSnackMachineQuery(id))));
      const moneyInMachine = track(inRequest(async () => getMoneyInMachine.execute(new GetMoneyInMachineQuery(id))));
      const answeredWhileHeld = await settlesWithin(Promise.all([snackMachine, moneyInMachine]), 2_000);
      held.release();

      expect(answeredWhileHeld).toBe(true);
      await expect(snackMachine).resolves.toMatchObject({
        moneyInside: { amount: '$263.60' },
        moneyInTransaction: { amount: '¢0' },
      });
      await expect(moneyInMachine).resolves.toEqual({
        moneyInside: { amount: '$263.60' },
        moneyInTransaction: { amount: '¢0' },
      });
      await expect(inserting).resolves.toBeUndefined();
    });

    it('should lock only the snack machine, so that a machine sharing its snacks sells at the same time', async () => {
      const firstId = await aSnackMachine({ inserted: [Money.Dollar] });
      const secondId = await aSnackMachine({ inserted: [Money.Dollar] });
      const execute = vi.spyOn(orm.em.getDriver().getConnection('write'), 'execute');
      const held = holdNext('save');
      const buyingFromFirst = track(buySnack.execute(new BuySnackCommand(firstId, gumPosition)));
      await reachesTheHold(buyingFromFirst, held);

      const buyingFromSecond = track(buySnack.execute(new BuySnackCommand(secondId, gumPosition)));
      const soldWhileHeld = await settlesWithin(buyingFromSecond, 5_000);
      const waitersWhileHeld = await lockWaiters();
      held.release();
      await expect(buyingFromFirst).resolves.toBeUndefined();

      expect(soldWhileHeld).toBe(true);
      expect(waitersWhileHeld).toBe(0);
      const queries = execute.mock.calls.map(([query]) => query);
      const snackMachineRead = expect.stringMatching(
        / from "snack_machine" as "s0" where "s0"\."id" = \? limit \? for update$/,
      );
      const slotsRead = expect.stringMatching(
        / from "slot" as "s0" where "s0"\."snack_machine_id" in \(\?\) for update$/,
      );
      expect(queries.filter((query) => query.includes('for update'))).toEqual([
        snackMachineRead,
        slotsRead,
        snackMachineRead,
        slotsRead,
      ]);
      const snacksRead = expect.not.stringContaining('for update');
      expect(queries.filter((query) => query.includes(' from "snack" '))).toEqual([snacksRead, snacksRead]);
      await expect(stateOf(firstId)).resolves.toMatchObject({ quantities: [10, 10, 9] });
      await expect(stateOf(secondId)).resolves.toMatchObject({ quantities: [10, 10, 9] });
    });

    it('should stage one deleted event when the snack machine is deleted twice at the same time', async () => {
      const id = await aSnackMachine();
      const held = holdNext('delete');
      const firstDelete = track(deleteSnackMachine.execute(new DeleteSnackMachineCommand(id)));
      await reachesTheHold(firstDelete, held);

      const secondDelete = track(deleteSnackMachine.execute(new DeleteSnackMachineCommand(id)));
      await waitsForTheLock(secondDelete);
      held.release();

      await expect(firstDelete).resolves.toBeUndefined();
      await expect(secondDelete).resolves.toBeUndefined();
      await expect(snackMachinesWith(id)).resolves.toBe(0);
      await expect(stagedEvents()).resolves.toEqual([EventType.SnackMachineDeleted]);
    });

    it('should make a purchase wait for a delete and then refuse it without staging an event', async () => {
      const id = await aSnackMachine({ inserted: [Money.Dollar] });
      const held = holdNext('delete');
      const deleting = track(deleteSnackMachine.execute(new DeleteSnackMachineCommand(id)));
      await reachesTheHold(deleting, held);

      const buying = track(buySnack.execute(new BuySnackCommand(id, gumPosition)));
      await waitsForTheLock(buying);
      held.release();

      await expect(deleting).resolves.toBeUndefined();
      await expect(buying).rejects.toThrow(new NotFoundException(`Snack machine with id ${id.value} not found`));
      await expect(snackMachinesWith(id)).resolves.toBe(0);
      await expect(stagedEvents()).resolves.toEqual([EventType.SnackMachineDeleted]);
    });
  });

  describe.each([
    { context: 'on its own', within: <T>(work: () => Promise<T>): Promise<T> => work() },
    { context: 'inside a request context', within: <T>(work: () => Promise<T>): Promise<T> => inRequest(work) },
  ])('when a command runs $context', ({ within }) => {
    it('should insert money', async () => {
      const id = await aSnackMachine();

      await within(async () => insertMoney.execute(new InsertMoneyCommand(id, Money.Dollar)));

      await expect(stateOf(id)).resolves.toEqual({
        moneyInside: [10, 10, 10, 11, 10, 10],
        moneyInTransaction: 1,
        quantities: [10, 10, 10],
      });
      await expect(stagedEvents()).resolves.toEqual([EventType.MoneyInserted]);
    });

    it('should buy a snack', async () => {
      const id = await aSnackMachine({ inserted: [Money.Dollar] });

      await within(async () => buySnack.execute(new BuySnackCommand(id, gumPosition)));

      await expect(stateOf(id)).resolves.toEqual({
        moneyInside: [10, 10, 10, 11, 10, 10],
        moneyInTransaction: 0,
        quantities: [10, 10, 9],
      });
      await expect(stagedEvents()).resolves.toEqual([EventType.SnackBought]);
    });

    it('should return the money in transaction', async () => {
      const id = await aSnackMachine({ inserted: [Money.Dollar] });

      await within(async () => returnMoney.execute(new ReturnMoneyCommand(id)));

      await expect(stateOf(id)).resolves.toEqual({
        moneyInside: [10, 10, 10, 10, 10, 10],
        moneyInTransaction: 0,
        quantities: [10, 10, 10],
      });
      await expect(stagedEvents()).resolves.toEqual([EventType.MoneyReturned]);
    });

    it('should load snacks', async () => {
      const id = await aSnackMachine();

      await within(async () => loadSnacks.execute(new LoadSnacksCommand(id, gumPosition, 5)));

      await expect(stateOf(id)).resolves.toEqual({
        moneyInside: [10, 10, 10, 10, 10, 10],
        moneyInTransaction: 0,
        quantities: [10, 10, 15],
      });
      await expect(stagedEvents()).resolves.toEqual([EventType.SnacksLoaded]);
    });

    it('should unload the money', async () => {
      const id = await aSnackMachine();

      await expect(within(async () => snackMachineService.unloadMoney(id))).resolves.toEqual({
        money: [10, 10, 10, 10, 10, 10],
      });

      await expect(stateOf(id)).resolves.toEqual({
        moneyInside: [0, 0, 0, 0, 0, 0],
        moneyInTransaction: 0,
        quantities: [10, 10, 10],
      });
      await expect(stagedEvents()).resolves.toEqual([EventType.MoneyUnloaded]);
    });

    it('should delete the snack machine', async () => {
      const id = await aSnackMachine();

      await within(async () => deleteSnackMachine.execute(new DeleteSnackMachineCommand(id)));

      await expect(snackMachinesWith(id)).resolves.toBe(0);
      await expect(stagedEvents()).resolves.toEqual([EventType.SnackMachineDeleted]);
    });
  });

  it('should refuse to lock a snack machine outside a transaction', async () => {
    const id = await aSnackMachine();

    await expect(inRequest(async () => repository.findOne(id, { lock: true }))).rejects.toThrow(
      'An open transaction is required for this operation',
    );
  });

  it('should answer the query that follows a command in the same request with the committed state', async () => {
    const id = await aSnackMachine();
    const respond = (command: () => Promise<void>) =>
      inRequest(async () => {
        await command();
        return getSnackMachine.execute(new GetSnackMachineQuery(id));
      });

    await expect(
      respond(async () => insertMoney.execute(new InsertMoneyCommand(id, Money.Dollar))),
    ).resolves.toMatchObject({
      moneyInside: { amount: '$264.60' },
      moneyInTransaction: { amount: '$1.00' },
    });
    await expect(respond(async () => buySnack.execute(new BuySnackCommand(id, gumPosition)))).resolves.toMatchObject({
      moneyInTransaction: { amount: '¢0' },
      slots: [{ snackPile: { quantity: 10 } }, { snackPile: { quantity: 10 } }, { snackPile: { quantity: 9 } }],
    });
    await expect(
      respond(async () => loadSnacks.execute(new LoadSnacksCommand(id, gumPosition, 5))),
    ).resolves.toMatchObject({
      slots: [{ snackPile: { quantity: 10 } }, { snackPile: { quantity: 10 } }, { snackPile: { quantity: 14 } }],
    });
    await expect(
      respond(async () => insertMoney.execute(new InsertMoneyCommand(id, Money.Quarter))),
    ).resolves.toMatchObject({
      moneyInTransaction: { amount: '¢25' },
    });
    await expect(respond(async () => returnMoney.execute(new ReturnMoneyCommand(id)))).resolves.toMatchObject({
      moneyInside: { amount: '$264.60' },
      moneyInTransaction: { amount: '¢0' },
    });
  });

  it('should count every insert when ten inserts arrive at the same time', async () => {
    const id = await aSnackMachine();
    const findOne = repository.findOne.bind(repository);
    vi.spyOn(repository, 'findOne').mockImplementation(async (snackMachineId, options) => {
      const snackMachine = await findOne(snackMachineId, options);
      await sleep(50);
      return snackMachine;
    });

    await Promise.all(
      Array.from({ length: 10 }, () => track(insertMoney.execute(new InsertMoneyCommand(id, Money.Dollar)))),
    );

    await expect(stateOf(id)).resolves.toEqual({
      moneyInside: [10, 10, 10, 20, 10, 10],
      moneyInTransaction: 10,
      quantities: [10, 10, 10],
    });
    await expect(stagedEvents()).resolves.toEqual(Array.from({ length: 10 }, () => EventType.MoneyInserted));
  });
});
