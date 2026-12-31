import { isRaw, MikroORM, RequestContext, UniqueConstraintViolationException } from '@mikro-orm/core';
import { Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@vending-machines/config';
import { EventType } from '@vending-machines/events';
import { OutboxEntity } from '@vending-machines/events/outbox';
import { LoggerModule } from '@vending-machines/logger';
import { type CoinsAndNotes, Id, InvalidOperationException, Money } from '@vending-machines/shared';
import { EntityNotFoundException } from '@vending-machines/shared/application';
import Currency from 'currency.js';
import { BuySnackCommand } from '../../application/commands/buy-snack.command';
import { BuySnackHandler } from '../../application/commands/buy-snack.handler';
import { CreateSnackMachineCommand } from '../../application/commands/create-snack-machine.command';
import { CreateSnackMachineHandler } from '../../application/commands/create-snack-machine.handler';
import { DeleteSnackMachineCommand } from '../../application/commands/delete-snack-machine.command';
import { DeleteSnackMachineHandler } from '../../application/commands/delete-snack-machine.handler';
import { InsertMoneyCommand } from '../../application/commands/insert-money.command';
import { InsertMoneyHandler } from '../../application/commands/insert-money.handler';
import { LoadSnacksCommand } from '../../application/commands/load-snacks.command';
import { LoadSnacksHandler } from '../../application/commands/load-snacks.handler';
import { ReturnMoneyCommand } from '../../application/commands/return-money.command';
import { ReturnMoneyHandler } from '../../application/commands/return-money.handler';
import { MoneyUnloads } from '../../application/ports/money-unloads';
import { GetMoneyInMachineHandler } from '../../application/queries/get-money-in-machine.handler';
import { GetMoneyInMachineQuery } from '../../application/queries/get-money-in-machine.query';
import { GetSnackMachineHandler } from '../../application/queries/get-snack-machine.handler';
import { GetSnackMachineQuery } from '../../application/queries/get-snack-machine.query';
import { SnackMachineService } from '../../application/snack-machine.service';
import { snackMachineEnv } from '../../config/snack-machine.env';
import { Snack } from '../../domain/snack';
import { SnackMachineFactory } from '../../domain/snack-machine.factory';
import { SnackMachineRepository } from '../../domain/snack-machine.repository';
import { SnackPile } from '../../domain/snack-pile';
import { DatabaseModule } from '../../infrastructure/persistence/database.module';
import MoneyUnloadEntity from '../../infrastructure/persistence/money-unload.entity';
import SnackMachineCreationEntity from '../../infrastructure/persistence/snack-machine-creation.entity';
import SnackMachineEntity from '../../infrastructure/persistence/snack-machine.entity';
import SnackEntity from '../../infrastructure/persistence/snack.entity';

interface Deferred {
  readonly promise: Promise<void>;
  readonly resolve: () => void;
}

interface HeldCall {
  readonly reached: Promise<void>;
  readonly release: () => void;
}

const gumPosition = 3;

const creationEvents = [
  EventType.SnackMachineCreated,
  EventType.SnacksLoaded,
  EventType.SnacksLoaded,
  EventType.SnacksLoaded,
  EventType.MoneyLoaded,
];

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
  let moneyUnloads: MoneyUnloads;
  let buySnack: BuySnackHandler;
  let createSnackMachine: CreateSnackMachineHandler;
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
    const snackMachine = new SnackMachineFactory().create();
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

  const receipts = async () =>
    Object.fromEntries(
      (await orm.em.fork().find(MoneyUnloadEntity, {})).map(({ operationId, snackMachineId, money }) => [
        operationId,
        {
          snackMachineId,
          money: [
            money.oneCentCount,
            money.tenCentCount,
            money.quarterCount,
            money.oneDollarCount,
            money.fiveDollarCount,
            money.twentyDollarCount,
          ],
        },
      ]),
    );

  beforeAll(async () => {
    vi.spyOn(Logger, 'log').mockImplementation(() => undefined);
    module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot(snackMachineEnv), LoggerModule, DatabaseModule],
      providers: [
        BuySnackHandler,
        CreateSnackMachineHandler,
        DeleteSnackMachineHandler,
        GetMoneyInMachineHandler,
        GetSnackMachineHandler,
        InsertMoneyHandler,
        LoadSnacksHandler,
        ReturnMoneyHandler,
        SnackMachineFactory,
        SnackMachineService,
      ],
    }).compile();
    await module.init();
    orm = module.get(MikroORM);
    repository = module.get<SnackMachineRepository>(SnackMachineRepository);
    moneyUnloads = module.get<MoneyUnloads>(MoneyUnloads);
    buySnack = module.get(BuySnackHandler);
    createSnackMachine = module.get(CreateSnackMachineHandler);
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

  it('should create one snack machine when an operation is repeated and leave it as it is', async () => {
    const operationId = Id.generate();
    const id = await createSnackMachine.execute(new CreateSnackMachineCommand(operationId));
    await insertMoney.execute(new InsertMoneyCommand(id, Money.Dollar));

    await expect(createSnackMachine.execute(new CreateSnackMachineCommand(operationId))).resolves.toEqual(id);

    await expect(stateOf(id)).resolves.toEqual({
      moneyInside: [10, 10, 10, 11, 10, 10],
      moneyInTransaction: 1,
      quantities: [10, 10, 10],
    });
    await expect(orm.em.fork().count(SnackMachineEntity)).resolves.toBe(1);
    await expect(stagedEvents()).resolves.toEqual([...creationEvents, EventType.MoneyInserted]);
  });

  it('should create one snack machine when an operation arrives twice at the same time', async () => {
    const operationId = Id.generate();
    const held = holdNext('save');
    const first = track(createSnackMachine.execute(new CreateSnackMachineCommand(operationId)));
    await reachesTheHold(first, held);

    const second = track(createSnackMachine.execute(new CreateSnackMachineCommand(operationId)));
    await waitsForTheLock(second);
    held.release();

    await expect(second).resolves.toEqual(await first);
    await expect(orm.em.fork().count(SnackMachineEntity)).resolves.toBe(1);
    await expect(stagedEvents()).resolves.toEqual(creationEvents);
  });

  it('should forget the operation that created a snack machine when the snack machine is deleted', async () => {
    const id = await createSnackMachine.execute(new CreateSnackMachineCommand(Id.generate()));

    await deleteSnackMachine.execute(new DeleteSnackMachineCommand(id));

    await expect(orm.em.fork().count(SnackMachineCreationEntity)).resolves.toBe(0);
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
      await expect(buying).resolves.toEqual(Money.None);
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

      await expect(firstPurchase).resolves.toEqual(new Money(0, 0, 0, 4, 0, 0));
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
      await expect(buying).resolves.toEqual(Money.None);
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
      const unloading = track(snackMachineService.unloadMoney(id, Id.generate()));
      await reachesTheHold(unloading, held);

      const inserting = track(insertMoney.execute(new InsertMoneyCommand(id, Money.Dollar)));
      await waitsForTheLock(inserting);
      held.release();

      await expect(unloading).resolves.toEqual(new Money(10, 10, 10, 10, 10, 10));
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
      await expect(returning).resolves.toEqual(Money.Dollar);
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
        moneyInside: new Money(10, 10, 10, 10, 10, 10),
        moneyInTransaction: new Currency(0),
      });
      await expect(moneyInMachine).resolves.toEqual({
        moneyInside: new Currency(263.6),
        moneyInTransaction: new Currency(0),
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
      await expect(buyingFromFirst).resolves.toEqual(Money.None);

      expect(soldWhileHeld).toBe(true);
      expect(waitersWhileHeld).toBe(0);
      const queries = execute.mock.calls.map(([query]) => (isRaw(query) ? query.sql : query));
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
      await expect(buying).rejects.toThrow(new EntityNotFoundException(`Snack machine with id ${id.value} not found`));
      await expect(snackMachinesWith(id)).resolves.toBe(0);
      await expect(stagedEvents()).resolves.toEqual([EventType.SnackMachineDeleted]);
    });
  });

  describe('when the money of a snack machine is unloaded under an operation id', () => {
    const allMoney: CoinsAndNotes = [10, 10, 10, 10, 10, 10];
    const noMoney: CoinsAndNotes = [0, 0, 0, 0, 0, 0];

    it('should unload once and return the same money when the operation is applied twice in a row', async () => {
      const id = await aSnackMachine();
      const operationId = Id.generate();

      await expect(snackMachineService.unloadMoney(id, operationId)).resolves.toEqual(new Money(...allMoney));
      await expect(snackMachineService.unloadMoney(id, operationId)).resolves.toEqual(new Money(...allMoney));

      await expect(stateOf(id)).resolves.toMatchObject({ moneyInside: noMoney });
      await expect(stagedEvents()).resolves.toEqual([EventType.MoneyUnloaded]);
      await expect(receipts()).resolves.toEqual({ [operationId.value]: { snackMachineId: id.value, money: allMoney } });
    });

    it('should unload once and return the same money to both when the operation is applied twice at the same time', async () => {
      const id = await aSnackMachine();
      const operationId = Id.generate();
      const held = holdNext('save');
      const first = track(snackMachineService.unloadMoney(id, operationId));
      await reachesTheHold(first, held);

      const second = track(snackMachineService.unloadMoney(id, operationId));
      await waitsForTheLock(second);
      held.release();

      await expect(first).resolves.toEqual(new Money(...allMoney));
      await expect(second).resolves.toEqual(new Money(...allMoney));
      await expect(stateOf(id)).resolves.toMatchObject({ moneyInside: noMoney });
      await expect(stagedEvents()).resolves.toEqual([EventType.MoneyUnloaded]);
      await expect(receipts()).resolves.toEqual({ [operationId.value]: { snackMachineId: id.value, money: allMoney } });
    });

    it('should return no money to a second operation once the first one unloaded the snack machine', async () => {
      const id = await aSnackMachine();
      const firstOperationId = Id.generate();
      const secondOperationId = Id.generate();

      await expect(snackMachineService.unloadMoney(id, firstOperationId)).resolves.toEqual(new Money(...allMoney));
      await expect(snackMachineService.unloadMoney(id, secondOperationId)).resolves.toEqual(new Money(...noMoney));

      await expect(stateOf(id)).resolves.toMatchObject({ moneyInside: noMoney });
      await expect(stagedEvents()).resolves.toEqual([EventType.MoneyUnloaded, EventType.MoneyUnloaded]);
      await expect(receipts()).resolves.toEqual({
        [firstOperationId.value]: { snackMachineId: id.value, money: allMoney },
        [secondOperationId.value]: { snackMachineId: id.value, money: noMoney },
      });
    });

    it('should roll the receipt back with the unload when the snack machine cannot be saved, so that a retry unloads it', async () => {
      const id = await aSnackMachine();
      const operationId = Id.generate();
      const save = repository.save.bind(repository);
      vi.spyOn(repository, 'save').mockImplementationOnce(async (snackMachine) => {
        await save(snackMachine);
        throw new Error('the commit failed');
      });

      await expect(snackMachineService.unloadMoney(id, operationId)).rejects.toThrow('the commit failed');

      await expect(receipts()).resolves.toEqual({});
      await expect(stateOf(id)).resolves.toMatchObject({ moneyInside: allMoney });
      await expect(stagedEvents()).resolves.toEqual([]);
      await expect(snackMachineService.unloadMoney(id, operationId)).resolves.toEqual(new Money(...allMoney));
      await expect(stateOf(id)).resolves.toMatchObject({ moneyInside: noMoney });
      await expect(receipts()).resolves.toEqual({ [operationId.value]: { snackMachineId: id.value, money: allMoney } });
    });

    it('should delete the receipts of a deleted snack machine and keep those of another one', async () => {
      const id = await aSnackMachine();
      const otherId = await aSnackMachine();
      const otherOperationId = Id.generate();
      await snackMachineService.unloadMoney(id, Id.generate());
      await snackMachineService.unloadMoney(id, Id.generate());
      await snackMachineService.unloadMoney(otherId, otherOperationId);

      await deleteSnackMachine.execute(new DeleteSnackMachineCommand(id));

      await expect(snackMachinesWith(id)).resolves.toBe(0);
      await expect(receipts()).resolves.toEqual({
        [otherOperationId.value]: { snackMachineId: otherId.value, money: allMoney },
      });
    });

    it('should refuse a repeat of an operation whose snack machine was deleted since, and record nothing', async () => {
      const id = await aSnackMachine();
      const operationId = Id.generate();
      await expect(snackMachineService.unloadMoney(id, operationId)).resolves.toEqual(new Money(...allMoney));
      await deleteSnackMachine.execute(new DeleteSnackMachineCommand(id));

      await expect(snackMachineService.unloadMoney(id, operationId)).rejects.toThrow(
        new EntityNotFoundException(`Snack machine with id ${id.value} not found`),
      );

      await expect(snackMachinesWith(id)).resolves.toBe(0);
      await expect(receipts()).resolves.toEqual({});
      await expect(stagedEvents()).resolves.toEqual([EventType.MoneyUnloaded, EventType.SnackMachineDeleted]);
    });

    it('should refuse an operation whose snack machine was deleted while it waited for its lock', async () => {
      const id = await aSnackMachine();
      const held = holdNext('delete');
      const deleting = track(deleteSnackMachine.execute(new DeleteSnackMachineCommand(id)));
      await reachesTheHold(deleting, held);

      const unloading = track(snackMachineService.unloadMoney(id, Id.generate()));
      await waitsForTheLock(unloading);
      held.release();

      await expect(deleting).resolves.toBeUndefined();
      await expect(unloading).rejects.toThrow(
        new EntityNotFoundException(`Snack machine with id ${id.value} not found`),
      );
      await expect(snackMachinesWith(id)).resolves.toBe(0);
      await expect(receipts()).resolves.toEqual({});
      await expect(stagedEvents()).resolves.toEqual([EventType.SnackMachineDeleted]);
    });

    it('should answer a repeated operation at once while another command holds the lock of the snack machine', async () => {
      const id = await aSnackMachine();
      const operationId = Id.generate();
      await expect(snackMachineService.unloadMoney(id, operationId)).resolves.toEqual(new Money(...allMoney));
      const held = holdNext('save');
      const inserting = track(insertMoney.execute(new InsertMoneyCommand(id, Money.Dollar)));
      await reachesTheHold(inserting, held);

      const repeat = track(snackMachineService.unloadMoney(id, operationId));
      const answeredWhileHeld = await settlesWithin(repeat, 5_000);
      const waitersWhileHeld = await lockWaiters();
      held.release();

      expect(answeredWhileHeld).toBe(true);
      expect(waitersWhileHeld).toBe(0);
      await expect(repeat).resolves.toEqual(new Money(...allMoney));
      await expect(inserting).resolves.toBeUndefined();
      await expect(stateOf(id)).resolves.toMatchObject({ moneyInside: [0, 0, 0, 1, 0, 0] });
      await expect(stagedEvents()).resolves.toEqual([EventType.MoneyUnloaded, EventType.MoneyInserted]);
    });

    it('should refuse an unknown snack machine and record nothing', async () => {
      const id = Id.generate();

      await expect(snackMachineService.unloadMoney(id, Id.generate())).rejects.toThrow(
        new EntityNotFoundException(`Snack machine with id ${id.value} not found`),
      );

      await expect(receipts()).resolves.toEqual({});
      await expect(stagedEvents()).resolves.toEqual([]);
    });

    it('should refuse to unload the money while money is in transaction and record nothing', async () => {
      const id = await aSnackMachine({ inserted: [Money.Dollar] });

      const unloading = snackMachineService.unloadMoney(id, Id.generate());

      await expect(unloading).rejects.toBeInstanceOf(InvalidOperationException);
      await expect(unloading).rejects.toThrow('Cannot unload money during transaction');
      await expect(receipts()).resolves.toEqual({});
      await expect(stateOf(id)).resolves.toEqual({
        moneyInside: [10, 10, 10, 11, 10, 10],
        moneyInTransaction: 1,
        quantities: [10, 10, 10],
      });
      await expect(stagedEvents()).resolves.toEqual([]);
    });

    it('should refuse to record a second receipt under the same operation id', async () => {
      const id = await aSnackMachine();
      const operationId = Id.generate();
      await inRequest(async () => moneyUnloads.record(operationId, id, Money.Dollar));

      await expect(
        inRequest(async () => moneyUnloads.record(operationId, id, Money.FiveDollar)),
      ).rejects.toBeInstanceOf(UniqueConstraintViolationException);

      await expect(receipts()).resolves.toEqual({
        [operationId.value]: { snackMachineId: id.value, money: [0, 0, 0, 1, 0, 0] },
      });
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

    it('should unload the money and record it under the operation id', async () => {
      const id = await aSnackMachine();
      const operationId = Id.generate();

      await expect(within(async () => snackMachineService.unloadMoney(id, operationId))).resolves.toEqual(
        new Money(10, 10, 10, 10, 10, 10),
      );

      await expect(stateOf(id)).resolves.toEqual({
        moneyInside: [0, 0, 0, 0, 0, 0],
        moneyInTransaction: 0,
        quantities: [10, 10, 10],
      });
      await expect(stagedEvents()).resolves.toEqual([EventType.MoneyUnloaded]);
      await expect(receipts()).resolves.toEqual({
        [operationId.value]: { snackMachineId: id.value, money: [10, 10, 10, 10, 10, 10] },
      });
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
    const respond = (command: () => Promise<unknown>) =>
      inRequest(async () => {
        await command();
        return getSnackMachine.execute(new GetSnackMachineQuery(id));
      });

    await expect(
      respond(async () => insertMoney.execute(new InsertMoneyCommand(id, Money.Dollar))),
    ).resolves.toMatchObject({
      moneyInside: new Money(10, 10, 10, 11, 10, 10),
      moneyInTransaction: new Currency(1),
    });
    await expect(respond(async () => buySnack.execute(new BuySnackCommand(id, gumPosition)))).resolves.toMatchObject({
      moneyInTransaction: new Currency(0),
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
      moneyInTransaction: new Currency(0.25),
    });
    await expect(respond(async () => returnMoney.execute(new ReturnMoneyCommand(id)))).resolves.toMatchObject({
      moneyInside: new Money(10, 10, 10, 11, 10, 10),
      moneyInTransaction: new Currency(0),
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
