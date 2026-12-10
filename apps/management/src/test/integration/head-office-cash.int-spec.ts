import { MikroORM, RequestContext } from '@mikro-orm/core';
import { GatewayTimeoutException, Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { AggregateType, BalanceChangedEvent } from '@vending-machines/events';
import { type CoinsAndNotes, Id, Money, MoneyDto } from '@vending-machines/shared';
import { DatabaseModule } from '../../app/database/database.module';
import { BalanceChangedHandler } from '../../app/management/balance-changed.handler';
import { LoadCashToAtmHandler } from '../../app/management/commands/handlers/load-cash-to-atm.handler';
import { UnloadCashFromSnackMachineHandler } from '../../app/management/commands/handlers/unload-cash-from-snack-machine.handler';
import { LoadCashToAtmCommand } from '../../app/management/commands/impl/load-cash-to-atm.command';
import { UnloadCashFromSnackMachineCommand } from '../../app/management/commands/impl/unload-cash-from-snack-machine.command';
import { HeadOffice } from '../../app/management/head-office';
import { HeadOfficeRepository } from '../../app/management/head-office.repository.interface';
import { AtmProtoServiceClient } from '../../app/management/proto-clients/atm-proto-service.client';
import { SnackMachineProtoServiceClient } from '../../app/management/proto-clients/snack-machine-proto-service.client';
import { GetHeadOfficeHandler } from '../../app/management/queries/handlers/get-head-office.handler';
import { GetHeadOfficeQuery } from '../../app/management/queries/impl/get-head-office.query';

const deferred = () => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((onResolve) => {
    resolve = onResolve;
  });
  return { promise, resolve };
};

describe('Head-office cash moves against PostgreSQL', () => {
  const headOfficeId = Id.generate();
  const [atmId, otherAtmId] = [Id.generate(), Id.generate()];
  const [snackMachineId, otherSnackMachineId] = [Id.generate(), Id.generate()];
  const initialCash = new Money(1, 2, 3, 4, 5, 6);
  const initialCoinsAndNotes: CoinsAndNotes = [1, 2, 3, 4, 5, 6];
  const atmClient = { loadMoney: vi.fn<AtmProtoServiceClient['loadMoney']>(async () => undefined) };
  const snackMachineClient = {
    unloadMoney: vi.fn<SnackMachineProtoServiceClient['unloadMoney']>(async () => ({ money: [0, 0, 0, 0, 0, 0] })),
  };
  const releases: (() => void)[] = [];
  const running: Promise<unknown>[] = [];
  let module: TestingModule;
  let orm: MikroORM;
  let repository: HeadOfficeRepository;
  let loadCash: LoadCashToAtmHandler;
  let unloadCash: UnloadCashFromSnackMachineHandler;
  let balanceChanged: BalanceChangedHandler;
  let getHeadOffice: GetHeadOfficeHandler;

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

  const untilLockWaitersAre = (count: number): Promise<void> =>
    vi.waitFor(async () => expect(await lockWaiters()).toBe(count), { timeout: 5_000 });

  const holdNextLoadMoney = () => {
    const started = deferred();
    const released = deferred();
    releases.push(released.resolve);
    atmClient.loadMoney.mockImplementationOnce(async () => {
      started.resolve();
      await released.promise;
    });
    return { started: started.promise, release: released.resolve };
  };

  const holdNextUnloadMoney = (money: CoinsAndNotes) => {
    const started = deferred();
    const released = deferred();
    releases.push(released.resolve);
    snackMachineClient.unloadMoney.mockImplementationOnce(async () => {
      started.resolve();
      await released.promise;
      return { money };
    });
    return { started: started.promise, release: released.resolve };
  };

  beforeAll(async () => {
    vi.spyOn(Logger, 'log').mockImplementation(() => undefined);
    module = await Test.createTestingModule({
      imports: [DatabaseModule],
      providers: [
        LoadCashToAtmHandler,
        UnloadCashFromSnackMachineHandler,
        BalanceChangedHandler,
        GetHeadOfficeHandler,
        { provide: AtmProtoServiceClient, useValue: atmClient },
        { provide: SnackMachineProtoServiceClient, useValue: snackMachineClient },
      ],
    }).compile();
    await module.init();
    orm = module.get(MikroORM);
    repository = module.get(HeadOfficeRepository);
    loadCash = module.get(LoadCashToAtmHandler);
    unloadCash = module.get(UnloadCashFromSnackMachineHandler);
    balanceChanged = module.get(BalanceChangedHandler);
    getHeadOffice = module.get(GetHeadOfficeHandler);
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
    atmClient.loadMoney.mockReset();
    snackMachineClient.unloadMoney.mockReset();
  });

  afterAll(async () => {
    await module.close();
    vi.restoreAllMocks();
  });

  it('should make a second load of the cash wait for the first one, so that it loads nothing', async () => {
    const first = holdNextLoadMoney();
    const firstLoad = inBackground(loadCash.execute(new LoadCashToAtmCommand(headOfficeId, atmId)));
    await Promise.race([first.started, firstLoad]);

    const secondLoad = inBackground(loadCash.execute(new LoadCashToAtmCommand(headOfficeId, otherAtmId)));
    await untilLockWaitersAre(1);
    expect(atmClient.loadMoney).toHaveBeenCalledOnce();
    first.release();
    await Promise.all([firstLoad, secondLoad]);

    expect(atmClient.loadMoney.mock.calls).toStrictEqual([
      [{ id: atmId.value, money: initialCoinsAndNotes }],
      [{ id: otherAtmId.value, money: [0, 0, 0, 0, 0, 0] }],
    ]);
    const { cash } = await storedHeadOffice();
    expect(cash).toStrictEqual(Money.None);
  });

  it('should add up the cash of two snack machines that are unloaded at the same time', async () => {
    const first = holdNextUnloadMoney([0, 0, 0, 1, 0, 0]);
    snackMachineClient.unloadMoney.mockImplementationOnce(async () => ({ money: [0, 0, 0, 0, 1, 0] }));
    const firstUnload = inBackground(
      unloadCash.execute(new UnloadCashFromSnackMachineCommand(headOfficeId, snackMachineId)),
    );
    await Promise.race([first.started, firstUnload]);

    const secondUnload = inBackground(
      unloadCash.execute(new UnloadCashFromSnackMachineCommand(headOfficeId, otherSnackMachineId)),
    );
    await untilLockWaitersAre(1);
    expect(snackMachineClient.unloadMoney).toHaveBeenCalledOnce();
    first.release();
    await Promise.all([firstUnload, secondUnload]);

    expect(snackMachineClient.unloadMoney.mock.calls).toStrictEqual([
      [snackMachineId.value],
      [otherSnackMachineId.value],
    ]);
    const { cash } = await storedHeadOffice();
    expect(cash).toStrictEqual(Money.add(initialCash, new Money(0, 0, 0, 1, 1, 0)));
  });

  it('should keep the cash in the head office until the ATM has loaded it', async () => {
    const held = holdNextLoadMoney();
    const load = inBackground(loadCash.execute(new LoadCashToAtmCommand(headOfficeId, atmId)));
    await Promise.race([held.started, load]);

    const { cash: cashDuringTheLoad } = await storedHeadOffice();
    held.release();
    await load;

    expect(cashDuringTheLoad).toStrictEqual(initialCash);
    const { cash } = await storedHeadOffice();
    expect(cash).toStrictEqual(Money.None);
  });

  it('should leave the cash unchanged when the ATM fails to load it, and still let the next load proceed', async () => {
    atmClient.loadMoney.mockRejectedValueOnce(new GatewayTimeoutException());

    await expect(loadCash.execute(new LoadCashToAtmCommand(headOfficeId, atmId))).rejects.toBeInstanceOf(
      GatewayTimeoutException,
    );
    const { cash: cashAfterTheFailure } = await storedHeadOffice();
    await loadCash.execute(new LoadCashToAtmCommand(headOfficeId, atmId));

    expect(cashAfterTheFailure).toStrictEqual(initialCash);
    expect(atmClient.loadMoney.mock.calls).toStrictEqual([
      [{ id: atmId.value, money: initialCoinsAndNotes }],
      [{ id: atmId.value, money: initialCoinsAndNotes }],
    ]);
    const { cash } = await storedHeadOffice();
    expect(cash).toStrictEqual(Money.None);
  });

  it('should leave the cash unchanged when a snack machine fails to unload, and still let the next unload proceed', async () => {
    snackMachineClient.unloadMoney.mockRejectedValueOnce(new GatewayTimeoutException());
    snackMachineClient.unloadMoney.mockImplementationOnce(async () => ({ money: [0, 0, 0, 0, 0, 1] }));

    await expect(
      unloadCash.execute(new UnloadCashFromSnackMachineCommand(headOfficeId, snackMachineId)),
    ).rejects.toBeInstanceOf(GatewayTimeoutException);
    const { cash: cashAfterTheFailure } = await storedHeadOffice();
    await unloadCash.execute(new UnloadCashFromSnackMachineCommand(headOfficeId, snackMachineId));

    expect(cashAfterTheFailure).toStrictEqual(initialCash);
    const { cash } = await storedHeadOffice();
    expect(cash).toStrictEqual(Money.add(initialCash, Money.TwentyDollar));
  });

  it('should make a balance change wait for a cash move of the same head office, then apply both', async () => {
    const held = holdNextLoadMoney();
    const load = inBackground(loadCash.execute(new LoadCashToAtmCommand(headOfficeId, atmId)));
    await Promise.race([held.started, load]);

    const balanceChange = inBackground(
      balanceChanged.handle(
        new BalanceChangedEvent({ aggregateId: atmId, aggregateType: AggregateType.Atm, payload: { delta: '1.50' } }),
      ),
    );
    await untilLockWaitersAre(1);
    held.release();
    await Promise.all([load, balanceChange]);

    const headOffice = await storedHeadOffice();
    expect(headOffice.balance.value).toBe(1.5);
    expect(headOffice.cash).toStrictEqual(Money.None);
  });

  it('should answer a query at once, with the cash from before the move, while the cash moves', async () => {
    const held = holdNextLoadMoney();
    const load = inBackground(loadCash.execute(new LoadCashToAtmCommand(headOfficeId, atmId)));
    await Promise.race([held.started, load]);

    const start = performance.now();
    const headOffice = await inRequest(async () => getHeadOffice.execute(new GetHeadOfficeQuery(headOfficeId)));
    const elapsed = performance.now() - start;
    held.release();
    await load;

    expect(elapsed).toBeLessThan(1_000);
    expect(headOffice.cash).toStrictEqual(new MoneyDto(initialCash.amount));
  });

  it('should move the cash within a request and let the query of that request see the result', async () => {
    snackMachineClient.unloadMoney.mockImplementationOnce(async () => ({ money: [0, 0, 0, 0, 1, 0] }));

    const headOffice = await inRequest(async () => {
      await loadCash.execute(new LoadCashToAtmCommand(headOfficeId, atmId));
      await unloadCash.execute(new UnloadCashFromSnackMachineCommand(headOfficeId, snackMachineId));
      return getHeadOffice.execute(new GetHeadOfficeQuery(headOfficeId));
    });

    expect(headOffice.cash).toStrictEqual(new MoneyDto(Money.FiveDollar.amount));
    const { cash } = await storedHeadOffice();
    expect(cash).toStrictEqual(Money.FiveDollar);
  });

  it('should refuse to lock a head office outside a transaction', async () => {
    await expect(inRequest(async () => repository.findOne(headOfficeId, { lock: true }))).rejects.toThrow(
      'An open transaction is required for this operation',
    );
  });
});
