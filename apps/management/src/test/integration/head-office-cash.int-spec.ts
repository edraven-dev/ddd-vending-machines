import { MikroORM, RequestContext } from '@mikro-orm/core';
import { GatewayTimeoutException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@vending-machines/config';
import { AggregateType, EventType, MoneyTakenEvent } from '@vending-machines/events';
import { OutboxEntity } from '@vending-machines/events/outbox';
import { LoggerModule } from '@vending-machines/logger';
import { type CoinsAndNotes, Id, InvalidOperationException, Money } from '@vending-machines/shared';
import { EntityNotFoundException } from '@vending-machines/shared/application';
import type { MockInstance } from 'vitest';
import { z } from 'zod';
import { CashMovesService } from '../../application/cash-moves.service';
import { LoadCashToAtmCommand } from '../../application/commands/load-cash-to-atm.command';
import { LoadCashToAtmHandler } from '../../application/commands/load-cash-to-atm.handler';
import { UnloadCashFromSnackMachineCommand } from '../../application/commands/unload-cash-from-snack-machine.command';
import { UnloadCashFromSnackMachineHandler } from '../../application/commands/unload-cash-from-snack-machine.handler';
import { MoneyTakenHandler } from '../../application/events/money-taken.handler';
import { AtmGateway } from '../../application/ports/atm.gateway';
import { SnackMachineGateway } from '../../application/ports/snack-machine.gateway';
import { GetHeadOfficeHandler } from '../../application/queries/get-head-office.handler';
import { GetHeadOfficeQuery } from '../../application/queries/get-head-office.query';
import { managementEnv } from '../../config/management.env';
import { CashMoveRepository } from '../../domain/cash-move.repository';
import { HeadOffice } from '../../domain/head-office';
import { HeadOfficeRepository } from '../../domain/head-office.repository';
import { RetryCashMovesProcessor } from '../../infrastructure/jobs/retry-cash-moves.processor';
import CashMoveEntity from '../../infrastructure/persistence/cash-move.entity';
import { DatabaseModule } from '../../infrastructure/persistence/database.module';

type StoredMove = {
  id: string;
  kind: string;
  headOfficeId: string;
  machineId: string;
  money: CoinsAndNotes;
  attempts: number;
  lastAttemptAt: Date;
};

const deferred = () => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((onResolve) => {
    resolve = onResolve;
  });
  return { promise, resolve };
};

const isUuidV7 = (value: string): boolean => z.uuidv7().safeParse(value).success;

describe('Head-office cash moves against PostgreSQL', () => {
  const headOfficeId = Id.generate();
  const [atmId, otherAtmId] = [Id.generate(), Id.generate()];
  const [snackMachineId, otherSnackMachineId] = [Id.generate(), Id.generate()];
  const initialCash = new Money(1, 2, 3, 4, 5, 6);
  const initialCoinsAndNotes: CoinsAndNotes = [1, 2, 3, 4, 5, 6];
  const noCoinsAndNotes: CoinsAndNotes = [0, 0, 0, 0, 0, 0];
  const atmGateway = { loadMoney: vi.fn<AtmGateway['loadMoney']>(async () => undefined) };
  const snackMachineGateway = {
    unloadMoney: vi.fn<SnackMachineGateway['unloadMoney']>(async () => [0, 0, 0, 0, 0, 0]),
  };
  const releases: (() => void)[] = [];
  const running: Promise<unknown>[] = [];
  let module: TestingModule;
  let orm: MikroORM;
  let repository: HeadOfficeRepository;
  let cashMoveRepository: CashMoveRepository;
  let cashMoves: CashMovesService;
  let loadCash: LoadCashToAtmHandler;
  let unloadCash: UnloadCashFromSnackMachineHandler;
  let moneyTaken: MoneyTakenHandler;
  let getHeadOffice: GetHeadOfficeHandler;
  let retryCashMoves: RetryCashMovesProcessor;
  let log: MockInstance<typeof Logger.log>;
  let warn: MockInstance<typeof Logger.warn>;
  let logError: MockInstance<typeof Logger.error>;

  const silenceLogs = (): void => {
    log = vi.spyOn(Logger, 'log').mockImplementation(() => undefined);
    warn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
    logError = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
  };

  const inRequest = <T>(work: () => Promise<T>): Promise<T> => RequestContext.create(orm.em, work);

  const inBackground = <T>(work: Promise<T>): Promise<T> => {
    running.push(work.catch(() => undefined));
    return work;
  };

  const storedHeadOffice = async (): Promise<HeadOffice> => {
    const headOffice = await inRequest(async () => repository.findOne(headOfficeId));
    assert(headOffice, 'the head office should be stored');
    return headOffice;
  };

  const storedMoves = async (): Promise<StoredMove[]> =>
    (await orm.em.fork().find(CashMoveEntity, {}, { orderBy: { lastAttemptAt: 'asc', id: 'asc' } })).map(
      ({ id, kind, headOffice, machineId, money, attempts, lastAttemptAt }) => ({
        id,
        kind,
        headOfficeId: headOffice.id,
        machineId,
        money: [
          money.oneCentCount,
          money.tenCentCount,
          money.quarterCount,
          money.oneDollarCount,
          money.fiveDollarCount,
          money.twentyDollarCount,
        ],
        attempts,
        lastAttemptAt,
      }),
    );

  const theOnlyStoredMove = async (): Promise<StoredMove> => {
    const moves = await storedMoves();
    expect(moves).toHaveLength(1);
    const [move] = moves;
    return move;
  };

  const retryStaleMovesAt = async (at: Date): Promise<void> => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(at);
    try {
      await retryCashMoves.process();
    } finally {
      vi.useRealTimers();
    }
  };

  const secondsAfter = (date: Date, seconds: number): Date => new Date(date.getTime() + seconds * 1_000);

  const updateStoredMove = async (id: string, data: Partial<Pick<StoredMove, 'attempts' | 'lastAttemptAt'>>) => {
    await expect(orm.em.fork().nativeUpdate(CashMoveEntity, { id }, data)).resolves.toBe(1);
  };

  const lockWaiters = async (): Promise<number> => {
    const [row]: unknown[] = await orm.em
      .getConnection()
      .execute(
        "select count(*)::int as waiters from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'",
      );
    assert(
      typeof row === 'object' && row !== null && 'waiters' in row && typeof row.waiters === 'number',
      'pg_stat_activity should count the sessions waiting for a lock',
    );
    return row.waiters;
  };

  const waitUntilBlocked = async (work: Promise<unknown>): Promise<void> => {
    await Promise.race([
      vi.waitFor(async () => expect(await lockWaiters()).toBe(1), { timeout: 10_000, interval: 50 }),
      work.then(() => {
        throw new Error('the work finished without waiting for a lock');
      }),
    ]);
  };

  const headOfficeIsLocked = async (): Promise<boolean> => {
    const rows: unknown[] = await orm.em
      .getConnection()
      .execute('select id from head_office where id = ? for update skip locked', [headOfficeId.value]);
    return rows.length === 0;
  };

  const holdNextLoadMoney = () => {
    const started = deferred();
    const released = deferred();
    releases.push(released.resolve);
    atmGateway.loadMoney.mockImplementationOnce(async () => {
      started.resolve();
      await released.promise;
    });
    return { started: started.promise, release: released.resolve };
  };

  const holdNextUnloadMoney = (money: CoinsAndNotes) => {
    const started = deferred();
    const released = deferred();
    releases.push(released.resolve);
    snackMachineGateway.unloadMoney.mockImplementationOnce(async () => {
      started.resolve();
      await released.promise;
      return money;
    });
    return { started: started.promise, release: released.resolve };
  };

  const holdFirstLock = () => {
    const locked = deferred();
    const released = deferred();
    releases.push(released.resolve);
    const hold = async <T>(found: T): Promise<T> => {
      locked.resolve();
      await released.promise;
      return found;
    };
    const findHeadOffice = repository.findOne.bind(repository);
    const findMove = cashMoveRepository.findOne.bind(cashMoveRepository);
    vi.spyOn(repository, 'findOne').mockImplementationOnce(async (...args) => hold(await findHeadOffice(...args)));
    vi.spyOn(cashMoveRepository, 'findOne').mockImplementationOnce(async (...args) => hold(await findMove(...args)));
    return { locked: locked.promise, release: released.resolve };
  };

  const deleteHeadOffice = async (headOffice: HeadOffice): Promise<void> => {
    headOffice.delete();
    await repository.delete(headOffice);
  };

  const aWithdrawal = (fee: string) =>
    new MoneyTakenEvent({
      aggregateId: atmId,
      aggregateType: AggregateType.Atm,
      payload: { takenMoney: [0, 0, 0, 1, 0, 0], fee },
    });

  const query = () => inRequest(() => getHeadOffice.execute(new GetHeadOfficeQuery(headOfficeId)));

  const cashOnItsWay = async () => (await query()).cashMoves.map(({ machineId }) => machineId.value);

  const stagedEvents = async () =>
    (await orm.em.fork().find(OutboxEntity, {}, { orderBy: { position: 'asc' } })).map(({ eventType }) => eventType);

  const loadCashToAtm = (id = atmId) => loadCash.execute(new LoadCashToAtmCommand(headOfficeId, id));

  const unloadCashFromSnackMachine = (id = snackMachineId) =>
    unloadCash.execute(new UnloadCashFromSnackMachineCommand(headOfficeId, id));

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot(managementEnv), LoggerModule, DatabaseModule],
      providers: [
        CashMovesService,
        LoadCashToAtmHandler,
        UnloadCashFromSnackMachineHandler,
        MoneyTakenHandler,
        GetHeadOfficeHandler,
        RetryCashMovesProcessor,
        { provide: AtmGateway, useValue: atmGateway },
        { provide: SnackMachineGateway, useValue: snackMachineGateway },
      ],
    }).compile();
    await module.init();
    silenceLogs();
    orm = module.get(MikroORM);
    repository = module.get(HeadOfficeRepository);
    cashMoveRepository = module.get(CashMoveRepository);
    cashMoves = module.get(CashMovesService);
    loadCash = module.get(LoadCashToAtmHandler);
    unloadCash = module.get(UnloadCashFromSnackMachineHandler);
    moneyTaken = module.get(MoneyTakenHandler);
    getHeadOffice = module.get(GetHeadOfficeHandler);
    retryCashMoves = module.get(RetryCashMovesProcessor);
  });

  beforeEach(async () => {
    await orm.schema.clear();
    const headOffice = new HeadOffice(
      headOfficeId,
      [atmId, otherAtmId],
      [snackMachineId, otherSnackMachineId],
      new Date(Date.now() + 3_600_000),
    );
    headOffice.cash = initialCash;
    await inRequest(async () => repository.save(headOffice));
  });

  afterEach(async () => {
    for (const release of releases.splice(0)) {
      release();
    }
    await Promise.all(running.splice(0));
    atmGateway.loadMoney.mockReset();
    snackMachineGateway.unloadMoney.mockReset();
    vi.restoreAllMocks();
    silenceLogs();
  });

  afterAll(async () => {
    await module.close();
    vi.restoreAllMocks();
  });

  describe('loading the cash of the head office to an atm', () => {
    it('should commit the move before the call, send its id as the operation id, then delete the move', async () => {
      const movesDuringTheCall: StoredMove[][] = [];
      atmGateway.loadMoney.mockImplementationOnce(async () => {
        movesDuringTheCall.push(await storedMoves());
      });

      await expect(loadCashToAtm()).resolves.toStrictEqual(initialCash);

      expect(atmGateway.loadMoney.mock.calls).toStrictEqual([[atmId, initialCash, expect.any(Id)]]);
      const [[, , { value: operationId }]] = atmGateway.loadMoney.mock.calls;
      expect(isUuidV7(operationId)).toBe(true);
      expect(movesDuringTheCall).toMatchObject([
        [
          {
            id: operationId,
            kind: 'load-to-atm',
            headOfficeId: headOfficeId.value,
            machineId: atmId.value,
            money: initialCoinsAndNotes,
            attempts: 1,
          },
        ],
      ]);
      await expect(storedMoves()).resolves.toStrictEqual([]);
      const { cash } = await storedHeadOffice();
      expect(cash).toStrictEqual(Money.None);
    });

    it('should keep a load whose call timed out, with the cash out of the head office, and finish it with the same operation id 30 s later', async () => {
      atmGateway.loadMoney.mockRejectedValueOnce(new GatewayTimeoutException());

      await expect(loadCashToAtm()).resolves.toBeNull();

      const pending = await theOnlyStoredMove();
      expect(pending).toMatchObject({ kind: 'load-to-atm', money: initialCoinsAndNotes, attempts: 1 });
      const { cash: cashWhilePending } = await storedHeadOffice();
      expect(cashWhilePending).toStrictEqual(Money.None);

      await retryStaleMovesAt(secondsAfter(pending.lastAttemptAt, 31));

      expect(atmGateway.loadMoney.mock.calls).toStrictEqual([
        [atmId, initialCash, Id.from(pending.id)],
        [atmId, initialCash, Id.from(pending.id)],
      ]);
      await expect(storedMoves()).resolves.toStrictEqual([]);
      const { cash } = await storedHeadOffice();
      expect(cash).toStrictEqual(Money.None);
    });

    it('should retry a move only once its last attempt is more than 30 s old', async () => {
      atmGateway.loadMoney.mockRejectedValueOnce(new GatewayTimeoutException());
      await expect(loadCashToAtm()).resolves.toBeNull();
      const pending = await theOnlyStoredMove();

      await retryStaleMovesAt(secondsAfter(pending.lastAttemptAt, 29));
      await retryStaleMovesAt(secondsAfter(pending.lastAttemptAt, 30));

      expect(atmGateway.loadMoney).toHaveBeenCalledOnce();
      await expect(storedMoves()).resolves.toStrictEqual([pending]);

      await retryStaleMovesAt(secondsAfter(pending.lastAttemptAt, 31));

      expect(atmGateway.loadMoney).toHaveBeenCalledTimes(2);
      await expect(storedMoves()).resolves.toStrictEqual([]);
    });

    it('should count every failed retry, wait another 30 s after each, and keep the operation id until the atm answers', async () => {
      atmGateway.loadMoney
        .mockRejectedValueOnce(new GatewayTimeoutException())
        .mockRejectedValueOnce(new ServiceUnavailableException());
      await expect(loadCashToAtm()).resolves.toBeNull();
      const pending = await theOnlyStoredMove();
      const firstRetryAt = secondsAfter(pending.lastAttemptAt, 31);

      await retryStaleMovesAt(firstRetryAt);

      await expect(theOnlyStoredMove()).resolves.toStrictEqual({
        ...pending,
        attempts: 2,
        lastAttemptAt: firstRetryAt,
      });
      expect(warn).toHaveBeenCalledWith(
        `Cash move ${pending.id} (load-to-atm, head office ${headOfficeId.value}, machine ${atmId.value}) failed on attempt 2: ServiceUnavailableException: Service Unavailable`,
        'RetryCashMovesProcessor',
      );

      await retryStaleMovesAt(secondsAfter(firstRetryAt, 29));
      expect(atmGateway.loadMoney).toHaveBeenCalledTimes(2);

      await retryStaleMovesAt(secondsAfter(firstRetryAt, 31));

      expect(atmGateway.loadMoney.mock.calls.map(([, , operationId]) => operationId.value)).toStrictEqual([
        pending.id,
        pending.id,
        pending.id,
      ]);
      await expect(storedMoves()).resolves.toStrictEqual([]);
      const { cash } = await storedHeadOffice();
      expect(cash).toStrictEqual(Money.None);
    });

    it.each([
      { name: 'EntityNotFoundException', error: new EntityNotFoundException(`Atm with id ${atmId.value} not found`) },
      { name: 'InvalidOperationException', error: new InvalidOperationException('Money cannot be negative') },
    ])(
      'should refund the cash to the head office and delete the move when the atm refuses it with $name',
      async ({ error }) => {
        atmGateway.loadMoney.mockRejectedValueOnce(error);

        await expect(loadCashToAtm()).rejects.toBe(error);

        const { cash } = await storedHeadOffice();
        expect(cash).toStrictEqual(initialCash);
        await expect(storedMoves()).resolves.toStrictEqual([]);
      },
    );

    it('should refund the cash when a retry finds the atm gone', async () => {
      atmGateway.loadMoney
        .mockRejectedValueOnce(new GatewayTimeoutException())
        .mockRejectedValueOnce(new EntityNotFoundException(`Atm with id ${atmId.value} not found`));
      await expect(loadCashToAtm()).resolves.toBeNull();
      const pending = await theOnlyStoredMove();

      await retryStaleMovesAt(secondsAfter(pending.lastAttemptAt, 31));

      const { cash } = await storedHeadOffice();
      expect(cash).toStrictEqual(initialCash);
      await expect(storedMoves()).resolves.toStrictEqual([]);
      expect(warn).toHaveBeenCalledWith(
        `Cash move ${pending.id} (load-to-atm, head office ${headOfficeId.value}, machine ${atmId.value}) abandoned on attempt 2: EntityNotFoundException: Atm with id ${atmId.value} not found`,
        'RetryCashMovesProcessor',
      );
    });
  });

  describe('unloading the cash of a snack machine to the head office', () => {
    it('should commit the move before the call, send its id as the operation id, credit the money it returns, then delete the move', async () => {
      const movesDuringTheCall: StoredMove[][] = [];
      snackMachineGateway.unloadMoney.mockImplementationOnce(async () => {
        movesDuringTheCall.push(await storedMoves());
        return [0, 0, 0, 0, 1, 0];
      });

      await expect(unloadCashFromSnackMachine()).resolves.toStrictEqual(Money.FiveDollar);

      expect(snackMachineGateway.unloadMoney.mock.calls).toStrictEqual([[snackMachineId, expect.any(Id)]]);
      const [[, { value: operationId }]] = snackMachineGateway.unloadMoney.mock.calls;
      expect(isUuidV7(operationId)).toBe(true);
      expect(movesDuringTheCall).toMatchObject([
        [
          {
            id: operationId,
            kind: 'unload-from-snack-machine',
            headOfficeId: headOfficeId.value,
            machineId: snackMachineId.value,
            money: noCoinsAndNotes,
            attempts: 1,
          },
        ],
      ]);
      await expect(storedMoves()).resolves.toStrictEqual([]);
      const { cash } = await storedHeadOffice();
      expect(cash).toStrictEqual(Money.add(initialCash, Money.FiveDollar));
    });

    it('should credit an unload whose call timed out exactly once, with the money the snack machine returns when it is retried', async () => {
      snackMachineGateway.unloadMoney
        .mockRejectedValueOnce(new GatewayTimeoutException())
        .mockImplementationOnce(async () => [0, 0, 0, 0, 0, 1]);

      await expect(unloadCashFromSnackMachine()).resolves.toBeNull();

      const pending = await theOnlyStoredMove();
      expect(pending).toMatchObject({ kind: 'unload-from-snack-machine', money: noCoinsAndNotes, attempts: 1 });
      const { cash: cashWhilePending } = await storedHeadOffice();
      expect(cashWhilePending).toStrictEqual(initialCash);

      await retryStaleMovesAt(secondsAfter(pending.lastAttemptAt, 31));
      await retryStaleMovesAt(secondsAfter(pending.lastAttemptAt, 120));

      expect(snackMachineGateway.unloadMoney.mock.calls).toStrictEqual([
        [snackMachineId, Id.from(pending.id)],
        [snackMachineId, Id.from(pending.id)],
      ]);
      await expect(storedMoves()).resolves.toStrictEqual([]);
      const { cash } = await storedHeadOffice();
      expect(cash).toStrictEqual(Money.add(initialCash, Money.TwentyDollar));
    });

    it.each([
      {
        name: 'EntityNotFoundException',
        error: new EntityNotFoundException(`Snack machine with id ${snackMachineId.value} not found`),
      },
      {
        name: 'InvalidOperationException',
        error: new InvalidOperationException('Cannot unload money during transaction'),
      },
    ])('should credit nothing and delete the move when the snack machine refuses it with $name', async ({ error }) => {
      snackMachineGateway.unloadMoney.mockRejectedValueOnce(error);

      await expect(unloadCashFromSnackMachine()).rejects.toBe(error);

      const { cash } = await storedHeadOffice();
      expect(cash).toStrictEqual(initialCash);
      await expect(storedMoves()).resolves.toStrictEqual([]);
    });

    it('should keep an unload that is refused on a retry, and credit once the money the snack machine returns later', async () => {
      snackMachineGateway.unloadMoney
        .mockRejectedValueOnce(new GatewayTimeoutException())
        .mockRejectedValueOnce(new InvalidOperationException('Cannot unload money during transaction'))
        .mockImplementationOnce(async () => [0, 0, 0, 0, 0, 1]);
      await expect(unloadCashFromSnackMachine()).resolves.toBeNull();
      const pending = await theOnlyStoredMove();
      const firstRetryAt = secondsAfter(pending.lastAttemptAt, 31);

      await retryStaleMovesAt(firstRetryAt);

      await expect(theOnlyStoredMove()).resolves.toStrictEqual({
        ...pending,
        attempts: 2,
        lastAttemptAt: firstRetryAt,
      });
      const { cash: cashWhilePending } = await storedHeadOffice();
      expect(cashWhilePending).toStrictEqual(initialCash);
      expect(warn).toHaveBeenCalledWith(
        `Cash move ${pending.id} (unload-from-snack-machine, head office ${headOfficeId.value}, machine ${snackMachineId.value}) failed on attempt 2: InvalidOperationException: Cannot unload money during transaction`,
        'RetryCashMovesProcessor',
      );

      await retryStaleMovesAt(secondsAfter(firstRetryAt, 31));
      await retryStaleMovesAt(secondsAfter(firstRetryAt, 120));

      expect(snackMachineGateway.unloadMoney.mock.calls).toStrictEqual([
        [snackMachineId, Id.from(pending.id)],
        [snackMachineId, Id.from(pending.id)],
        [snackMachineId, Id.from(pending.id)],
      ]);
      await expect(storedMoves()).resolves.toStrictEqual([]);
      const { cash } = await storedHeadOffice();
      expect(cash).toStrictEqual(Money.add(initialCash, Money.TwentyDollar));
    });
  });

  describe('when moves meet', () => {
    it('should credit a move once when two runs of it finish at the same time', async () => {
      const move = await cashMoves.startUnloadFromSnackMachine(headOfficeId, snackMachineId);
      snackMachineGateway.unloadMoney.mockImplementation(async () => [0, 0, 0, 0, 1, 0]);
      const locked = deferred();
      const released = deferred();
      releases.push(released.resolve);
      const findOne = repository.findOne.bind(repository);
      vi.spyOn(repository, 'findOne').mockImplementationOnce(async (id, options) => {
        const headOffice = await findOne(id, options);
        locked.resolve();
        await released.promise;
        return headOffice;
      });

      const first = inBackground(cashMoves.run(move));
      await Promise.race([locked.promise, first]);
      const second = inBackground(cashMoves.run(move));
      await waitUntilBlocked(second);
      released.resolve();
      await Promise.all([first, second]);

      expect(snackMachineGateway.unloadMoney.mock.calls).toStrictEqual([
        [snackMachineId, move.id],
        [snackMachineId, move.id],
      ]);
      const { cash } = await storedHeadOffice();
      expect(cash).toStrictEqual(Money.add(initialCash, Money.FiveDollar));
      await expect(storedMoves()).resolves.toStrictEqual([]);
    });

    it('should let only one of two runs claim a move, and count one attempt', async () => {
      const { id } = await cashMoves.startLoadToAtm(headOfficeId, atmId);
      await updateStoredMove(id.value, { lastAttemptAt: secondsAfter(new Date(), -60) });
      const before = secondsAfter(new Date(), -30);
      const saved = deferred();
      const released = deferred();
      releases.push(released.resolve);
      const save = cashMoveRepository.save.bind(cashMoveRepository);
      vi.spyOn(cashMoveRepository, 'save').mockImplementationOnce(async (move) => {
        await save(move);
        saved.resolve();
        await released.promise;
      });

      const first = inBackground(cashMoves.claim(id, before));
      await Promise.race([saved.promise, first]);
      const second = inBackground(cashMoves.claim(id, before));
      await waitUntilBlocked(second);
      released.resolve();

      await expect(first).resolves.toMatchObject({ id, attempts: 2 });
      await expect(second).resolves.toBeNull();
      await expect(theOnlyStoredMove()).resolves.toMatchObject({ id: id.value, attempts: 2 });
    });

    it('should move the cash once when two loads of one head office start at the same time', async () => {
      const saved = deferred();
      const released = deferred();
      releases.push(released.resolve);
      const save = cashMoveRepository.save.bind(cashMoveRepository);
      vi.spyOn(cashMoveRepository, 'save').mockImplementationOnce(async (move) => {
        await save(move);
        saved.resolve();
        await released.promise;
      });

      const first = inBackground(loadCashToAtm(atmId));
      await Promise.race([saved.promise, first]);
      const second = inBackground(loadCashToAtm(otherAtmId));
      await waitUntilBlocked(second);
      released.resolve();
      await Promise.all([first, second]);

      const loads = atmGateway.loadMoney.mock.calls;
      expect(new Map(loads.map(([id, money]) => [id.value, money]))).toStrictEqual(
        new Map([
          [atmId.value, initialCash],
          [otherAtmId.value, Money.None],
        ]),
      );
      expect(new Set(loads.map(([, , operationId]) => operationId.value)).size).toBe(2);
      const { cash } = await storedHeadOffice();
      expect(cash).toStrictEqual(Money.None);
      await expect(storedMoves()).resolves.toStrictEqual([]);
    });

    it('should add up the cash of two snack machines whose unloads are credited at the same time', async () => {
      const firstMove = await cashMoves.startUnloadFromSnackMachine(headOfficeId, snackMachineId);
      const secondMove = await cashMoves.startUnloadFromSnackMachine(headOfficeId, otherSnackMachineId);
      snackMachineGateway.unloadMoney
        .mockImplementationOnce(async () => [0, 0, 0, 1, 0, 0])
        .mockImplementationOnce(async () => [0, 0, 0, 0, 1, 0]);
      const locked = deferred();
      const released = deferred();
      releases.push(released.resolve);
      const findOne = repository.findOne.bind(repository);
      vi.spyOn(repository, 'findOne').mockImplementationOnce(async (id, options) => {
        const headOffice = await findOne(id, options);
        locked.resolve();
        await released.promise;
        return headOffice;
      });

      const first = inBackground(cashMoves.run(firstMove));
      await Promise.race([locked.promise, first]);
      const second = inBackground(cashMoves.run(secondMove));
      await waitUntilBlocked(second);
      released.resolve();
      await Promise.all([first, second]);

      const { cash } = await storedHeadOffice();
      expect(cash).toStrictEqual(Money.add(initialCash, new Money(0, 0, 0, 1, 1, 0)));
      await expect(storedMoves()).resolves.toStrictEqual([]);
    });

    it('should not lock the head office while the atm loads the cash, so that a balance change applies meanwhile', async () => {
      const held = holdNextLoadMoney();
      const load = inBackground(loadCashToAtm());
      await Promise.race([held.started, load]);

      await expect(headOfficeIsLocked()).resolves.toBe(false);
      await moneyTaken.handle(aWithdrawal('1.50'));
      expect(await lockWaiters()).toBe(0);
      held.release();
      await load;

      const headOffice = await storedHeadOffice();
      expect(headOffice.balance.value).toBe(1.5);
      expect(headOffice.cash).toStrictEqual(Money.None);
    });

    it('should not lock the head office while the snack machine unloads, and keep a balance change made meanwhile', async () => {
      const held = holdNextUnloadMoney([0, 0, 0, 0, 1, 0]);
      const unload = inBackground(unloadCashFromSnackMachine());
      await Promise.race([held.started, unload]);

      await expect(headOfficeIsLocked()).resolves.toBe(false);
      await moneyTaken.handle(aWithdrawal('1.50'));
      expect(await lockWaiters()).toBe(0);
      held.release();
      await unload;

      const headOffice = await storedHeadOffice();
      expect(headOffice.balance.value).toBe(1.5);
      expect(headOffice.cash).toStrictEqual(Money.add(initialCash, Money.FiveDollar));
    });

    it('should answer a query at once while the cash moves, with the cash already out of the head office', async () => {
      const held = holdNextLoadMoney();
      const load = inBackground(loadCashToAtm());
      await Promise.race([held.started, load]);

      const start = performance.now();
      const { headOffice } = await query();
      const elapsed = performance.now() - start;
      held.release();
      await load;

      expect(elapsed).toBeLessThan(1_000);
      expect(headOffice.cash).toStrictEqual(Money.None);
    });

    it('should move the cash within a request and let the query of that request see the result', async () => {
      snackMachineGateway.unloadMoney.mockImplementationOnce(async () => [0, 0, 0, 0, 1, 0]);

      const { headOffice, cashMoves } = await inRequest(async () => {
        await loadCashToAtm();
        await unloadCashFromSnackMachine();
        return getHeadOffice.execute(new GetHeadOfficeQuery(headOfficeId));
      });

      expect(headOffice.cash).toStrictEqual(Money.FiveDollar);
      expect(cashMoves).toStrictEqual([]);
      const { cash } = await storedHeadOffice();
      expect(cash).toStrictEqual(Money.FiveDollar);
    });
  });

  describe('telling the pages', () => {
    const { MoneyLoaded, MoneyUnloaded, CashMoveStarted, CashMoveEnded } = EventType;

    it('should name the atm from the start of a load until its end', async () => {
      const held = holdNextLoadMoney();
      const load = inBackground(loadCashToAtm());
      await Promise.race([held.started, load]);

      await expect(cashOnItsWay()).resolves.toStrictEqual([atmId.value]);
      await expect(stagedEvents()).resolves.toStrictEqual([MoneyUnloaded, CashMoveStarted]);
      held.release();
      await load;

      await expect(cashOnItsWay()).resolves.toStrictEqual([]);
      await expect(stagedEvents()).resolves.toStrictEqual([MoneyUnloaded, CashMoveStarted, CashMoveEnded]);
    });

    it('should name the snack machine from the start of an unload until its end', async () => {
      const held = holdNextUnloadMoney([0, 0, 0, 0, 1, 0]);
      const unload = inBackground(unloadCashFromSnackMachine());
      await Promise.race([held.started, unload]);

      await expect(cashOnItsWay()).resolves.toStrictEqual([snackMachineId.value]);
      await expect(stagedEvents()).resolves.toStrictEqual([CashMoveStarted]);
      held.release();
      await unload;

      await expect(cashOnItsWay()).resolves.toStrictEqual([]);
      await expect(stagedEvents()).resolves.toStrictEqual([CashMoveStarted, MoneyLoaded, CashMoveEnded]);
    });

    it('should name a snack machine until its own cash arrives, whatever else happens to the cash of the head office', async () => {
      snackMachineGateway.unloadMoney.mockRejectedValueOnce(new ServiceUnavailableException());
      await expect(unloadCashFromSnackMachine()).resolves.toBeNull();
      const pending = await theOnlyStoredMove();

      await unloadCashFromSnackMachine(otherSnackMachineId);
      await loadCashToAtm();

      await expect(cashOnItsWay()).resolves.toStrictEqual([snackMachineId.value]);
      await retryStaleMovesAt(secondsAfter(pending.lastAttemptAt, 31));
      await expect(cashOnItsWay()).resolves.toStrictEqual([]);
    });

    it.each([
      {
        name: 'load',
        refuse: (error: Error) => atmGateway.loadMoney.mockRejectedValueOnce(error),
        move: () => loadCashToAtm(),
        events: [MoneyUnloaded, CashMoveStarted, MoneyLoaded, CashMoveEnded],
      },
      {
        name: 'unload',
        refuse: (error: Error) => snackMachineGateway.unloadMoney.mockRejectedValueOnce(error),
        move: () => unloadCashFromSnackMachine(),
        events: [CashMoveStarted, CashMoveEnded],
      },
    ])('should end a refused $name for the pages too', async ({ refuse, move, events }) => {
      const refusal = new EntityNotFoundException('not found');
      refuse(refusal);

      await expect(move()).rejects.toBe(refusal);

      await expect(cashOnItsWay()).resolves.toStrictEqual([]);
      await expect(stagedEvents()).resolves.toStrictEqual(events);
    });
  });

  describe('retrying', () => {
    it('should count every attempt that fails after the snack machine answered, then credit the unload once', async () => {
      snackMachineGateway.unloadMoney.mockImplementation(async () => [0, 0, 0, 0, 1, 0]);
      const connectionLost = new Error('Connection terminated unexpectedly');
      vi.spyOn(cashMoveRepository, 'delete')
        .mockRejectedValueOnce(connectionLost)
        .mockRejectedValueOnce(connectionLost);

      await expect(unloadCashFromSnackMachine()).resolves.toBeNull();

      const pending = await theOnlyStoredMove();
      expect(pending.attempts).toBe(1);
      const firstRetryAt = secondsAfter(pending.lastAttemptAt, 31);

      await retryStaleMovesAt(firstRetryAt);

      await expect(theOnlyStoredMove()).resolves.toStrictEqual({
        ...pending,
        attempts: 2,
        lastAttemptAt: firstRetryAt,
      });
      const { cash: cashAfterTheFailures } = await storedHeadOffice();
      expect(cashAfterTheFailures).toStrictEqual(initialCash);

      await retryStaleMovesAt(secondsAfter(firstRetryAt, 31));

      expect(snackMachineGateway.unloadMoney.mock.calls).toStrictEqual([
        [snackMachineId, Id.from(pending.id)],
        [snackMachineId, Id.from(pending.id)],
        [snackMachineId, Id.from(pending.id)],
      ]);
      const { cash } = await storedHeadOffice();
      expect(cash).toStrictEqual(Money.add(initialCash, Money.FiveDollar));
      await expect(storedMoves()).resolves.toStrictEqual([]);
    });

    it('should finish moves that were saved but never run, as after a crash', async () => {
      const load = await cashMoves.startLoadToAtm(headOfficeId, atmId);
      const unload = await cashMoves.startUnloadFromSnackMachine(headOfficeId, snackMachineId);
      snackMachineGateway.unloadMoney.mockImplementationOnce(async () => [0, 0, 0, 0, 1, 0]);
      await expect(storedMoves()).resolves.toHaveLength(2);

      await retryStaleMovesAt(secondsAfter(unload.lastAttemptAt, 31));

      expect(atmGateway.loadMoney.mock.calls).toStrictEqual([[atmId, initialCash, load.id]]);
      expect(snackMachineGateway.unloadMoney.mock.calls).toStrictEqual([[snackMachineId, unload.id]]);
      const { cash } = await storedHeadOffice();
      expect(cash).toStrictEqual(Money.FiveDollar);
      await expect(storedMoves()).resolves.toStrictEqual([]);
    });

    it('should log a move that fails again and still finish the next one', async () => {
      atmGateway.loadMoney
        .mockRejectedValueOnce(new GatewayTimeoutException())
        .mockRejectedValueOnce(new ServiceUnavailableException());
      snackMachineGateway.unloadMoney
        .mockRejectedValueOnce(new GatewayTimeoutException())
        .mockImplementationOnce(async () => [0, 0, 0, 0, 1, 0]);
      await expect(loadCashToAtm()).resolves.toBeNull();
      await expect(unloadCashFromSnackMachine()).resolves.toBeNull();
      const [failing, finishing] = await storedMoves();
      expect([failing.kind, finishing.kind]).toStrictEqual(['load-to-atm', 'unload-from-snack-machine']);
      const retryAt = secondsAfter(finishing.lastAttemptAt, 31);

      await retryStaleMovesAt(retryAt);

      expect(warn).toHaveBeenCalledWith(
        `Cash move ${failing.id} (load-to-atm, head office ${headOfficeId.value}, machine ${atmId.value}) failed on attempt 2: ServiceUnavailableException: Service Unavailable`,
        'RetryCashMovesProcessor',
      );
      await expect(storedMoves()).resolves.toStrictEqual([{ ...failing, attempts: 2, lastAttemptAt: retryAt }]);
      const { cash } = await storedHeadOffice();
      expect(cash).toStrictEqual(Money.FiveDollar);
    });

    it('should log an error when a move fails for the tenth time, and say when it finished', async () => {
      atmGateway.loadMoney
        .mockRejectedValueOnce(new GatewayTimeoutException())
        .mockRejectedValueOnce(new ServiceUnavailableException());
      await expect(loadCashToAtm()).resolves.toBeNull();
      const { id, lastAttemptAt } = await theOnlyStoredMove();
      await updateStoredMove(id, { attempts: 9 });
      const tenthAttemptAt = secondsAfter(lastAttemptAt, 31);

      await retryStaleMovesAt(tenthAttemptAt);

      const name = `Cash move ${id} (load-to-atm, head office ${headOfficeId.value}, machine ${atmId.value})`;
      expect(logError.mock.calls).toStrictEqual([
        [
          `${name} failed on attempt 10: ServiceUnavailableException: Service Unavailable`,
          undefined,
          'RetryCashMovesProcessor',
        ],
      ]);
      expect(warn.mock.calls).toStrictEqual([
        [`${name} goes on in the background: GatewayTimeoutException: Gateway Timeout`, 'CashMovesService'],
      ]);

      await retryStaleMovesAt(secondsAfter(tenthAttemptAt, 31));

      expect(log.mock.calls).toStrictEqual([[`${name} finished on attempt 11`, 'RetryCashMovesProcessor']]);
      await expect(storedMoves()).resolves.toStrictEqual([]);
    });

    it('should delete the pending moves of a head office that is deleted, so that nothing retries them', async () => {
      atmGateway.loadMoney.mockRejectedValueOnce(new GatewayTimeoutException());
      await expect(loadCashToAtm()).resolves.toBeNull();
      const pending = await theOnlyStoredMove();

      await inRequest(async () => {
        const headOffice = await repository.findOne(headOfficeId);
        assert(headOffice, 'the head office should be stored');
        headOffice.delete();
        await repository.delete(headOffice);
      });

      await expect(storedMoves()).resolves.toStrictEqual([]);
      await retryStaleMovesAt(secondsAfter(pending.lastAttemptAt, 31));
      expect(atmGateway.loadMoney).toHaveBeenCalledOnce();
    });

    it('should end a move whose head office is deleted during the call without an error', async () => {
      const held = holdNextUnloadMoney([0, 0, 0, 0, 1, 0]);
      const unload = inBackground(unloadCashFromSnackMachine());
      await Promise.race([held.started, unload]);

      await inRequest(async () => {
        const headOffice = await repository.findOne(headOfficeId);
        assert(headOffice, 'the head office should be stored');
        headOffice.delete();
        await repository.delete(headOffice);
      });
      held.release();

      await expect(unload).resolves.toStrictEqual(Money.FiveDollar);
      await expect(inRequest(async () => repository.findOne(headOfficeId))).resolves.toBeNull();
      await expect(storedMoves()).resolves.toStrictEqual([]);
    });
  });

  describe('finishing a move while its head office is deleted', () => {
    const notFound = new EntityNotFoundException('not found');
    const kinds = [
      {
        name: 'an unload to credit',
        start: () => cashMoves.startUnloadFromSnackMachine(headOfficeId, snackMachineId),
        answer: () => snackMachineGateway.unloadMoney.mockResolvedValueOnce([0, 0, 0, 0, 1, 0]),
        result: { status: 'fulfilled', value: Money.FiveDollar },
      },
      {
        name: 'a load to refund',
        start: () => cashMoves.startLoadToAtm(headOfficeId, atmId),
        answer: () => atmGateway.loadMoney.mockRejectedValueOnce(notFound),
        result: { status: 'rejected', reason: notFound },
      },
    ];

    it.each(kinds)('should finish both when the delete starts while $name holds a lock', async (kind) => {
      const move = await kind.start();
      kind.answer();
      const headOffice = await storedHeadOffice();
      const held = holdFirstLock();

      const finishing = inBackground(cashMoves.run(move));
      await Promise.race([held.locked, finishing]);
      const deleting = inBackground(inRequest(() => deleteHeadOffice(headOffice)));
      await waitUntilBlocked(deleting);
      held.release();

      await expect(Promise.allSettled([finishing, deleting])).resolves.toStrictEqual([
        kind.result,
        { status: 'fulfilled', value: undefined },
      ]);
      await expect(inRequest(async () => repository.findOne(headOfficeId))).resolves.toBeNull();
      await expect(storedMoves()).resolves.toStrictEqual([]);
    });

    it.each(kinds)('should finish both when $name waits for the delete', async (kind) => {
      const move = await kind.start();
      kind.answer();
      const headOffice = await storedHeadOffice();
      const deleted = deferred();
      const released = deferred();
      releases.push(released.resolve);

      const deleting = inBackground(
        inRequest(() =>
          orm.em.transactional(async () => {
            await deleteHeadOffice(headOffice);
            deleted.resolve();
            await released.promise;
          }),
        ),
      );
      await Promise.race([deleted.promise, deleting]);
      const finishing = inBackground(cashMoves.run(move));
      await waitUntilBlocked(finishing);
      released.resolve();

      await expect(Promise.allSettled([finishing, deleting])).resolves.toStrictEqual([
        kind.result,
        { status: 'fulfilled', value: undefined },
      ]);
      await expect(inRequest(async () => repository.findOne(headOfficeId))).resolves.toBeNull();
      await expect(storedMoves()).resolves.toStrictEqual([]);
    });
  });

  it('should index the moves by the time of their last attempt', async () => {
    await expect(
      orm.em
        .getConnection()
        .execute(
          "select indexdef from pg_indexes where schemaname = 'public' and tablename = 'cash_move' and indexname = 'cash_move_last_attempt_at_index'",
        ),
    ).resolves.toStrictEqual([
      { indexdef: 'CREATE INDEX cash_move_last_attempt_at_index ON public.cash_move USING btree (last_attempt_at)' },
    ]);
  });

  it('should refuse to lock a head office or a move outside a transaction', async () => {
    await expect(inRequest(async () => repository.findOne(headOfficeId, { lock: true }))).rejects.toThrow(
      'An open transaction is required for this operation',
    );
    await expect(inRequest(async () => cashMoveRepository.findOne(Id.generate(), { lock: true }))).rejects.toThrow(
      'An open transaction is required for this operation',
    );
  });
});
