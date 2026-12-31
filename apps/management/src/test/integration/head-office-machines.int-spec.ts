import { MikroORM, RequestContext } from '@mikro-orm/core';
import { GatewayTimeoutException, Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@vending-machines/config';
import { AggregateType, BalanceChangedEvent } from '@vending-machines/events';
import { LoggerModule } from '@vending-machines/logger';
import { Id, InvalidOperationException } from '@vending-machines/shared';
import { AddAtmCommand } from '../../application/commands/add-atm.command';
import { AddAtmHandler } from '../../application/commands/add-atm.handler';
import { AddSnackMachineCommand } from '../../application/commands/add-snack-machine.command';
import { AddSnackMachineHandler } from '../../application/commands/add-snack-machine.handler';
import { DeleteHeadOfficeCommand } from '../../application/commands/delete-head-office.command';
import { DeleteHeadOfficeHandler } from '../../application/commands/delete-head-office.handler';
import { BalanceChangedHandler } from '../../application/events/balance-changed.handler';
import { AtmGateway } from '../../application/ports/atm.gateway';
import { SnackMachineGateway } from '../../application/ports/snack-machine.gateway';
import { managementEnv } from '../../config/management.env';
import { HeadOffice } from '../../domain/head-office';
import { HeadOfficeRepository } from '../../domain/head-office.repository';
import { DatabaseModule } from '../../infrastructure/persistence/database.module';

const deferred = () => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((onResolve) => {
    resolve = onResolve;
  });
  return { promise, resolve };
};

describe('Adding machines to a head office against PostgreSQL', () => {
  const headOfficeId = Id.generate();
  const atmGateway = {
    create: vi.fn<AtmGateway['create']>(async () => undefined),
    delete: vi.fn<AtmGateway['delete']>(async () => undefined),
  };
  const snackMachineGateway = {
    create: vi.fn<SnackMachineGateway['create']>(async () => undefined),
    delete: vi.fn<SnackMachineGateway['delete']>(async () => undefined),
  };
  const releases: (() => void)[] = [];
  const running: Promise<unknown>[] = [];
  let module: TestingModule;
  let orm: MikroORM;
  let repository: HeadOfficeRepository;
  let addAtmHandler: AddAtmHandler;
  let addSnackMachineHandler: AddSnackMachineHandler;
  let deleteHandler: DeleteHeadOfficeHandler;
  let balanceChanged: BalanceChangedHandler;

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

  const aHeadOfficeWith = async (atms: number): Promise<HeadOffice> => {
    const atmIds = Array.from({ length: atms }, () => Id.generate());
    const headOffice = new HeadOffice(headOfficeId, atmIds, [Id.generate()], new Date(Date.now() + 3_600_000));
    await inRequest(async () => repository.save(headOffice));
    return storedHeadOffice();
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

  const addAtm = () => addAtmHandler.execute(new AddAtmCommand(headOfficeId));

  const addSnackMachine = () => addSnackMachineHandler.execute(new AddSnackMachineCommand(headOfficeId));

  /** Adds an ATM up to the point where its head office is saved with it, but not committed yet. */
  const addAtmWithoutCommit = async () => {
    const saved = deferred();
    const released = deferred();
    releases.push(released.resolve);
    const save = repository.save.bind(repository);
    vi.spyOn(repository, 'save')
      .mockImplementationOnce(save)
      .mockImplementationOnce(async (headOffice) => {
        await save(headOffice);
        saved.resolve();
        await released.promise;
      });
    const done = inBackground(addAtm());
    await Promise.race([saved.promise, done]);
    return { done, commit: released.resolve };
  };

  beforeAll(async () => {
    vi.spyOn(Logger, 'log').mockImplementation(() => undefined);
    module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot(managementEnv), LoggerModule, DatabaseModule],
      providers: [
        AddAtmHandler,
        AddSnackMachineHandler,
        DeleteHeadOfficeHandler,
        BalanceChangedHandler,
        { provide: AtmGateway, useValue: atmGateway },
        { provide: SnackMachineGateway, useValue: snackMachineGateway },
      ],
    }).compile();
    await module.init();
    orm = module.get(MikroORM);
    repository = module.get(HeadOfficeRepository);
    addAtmHandler = module.get(AddAtmHandler);
    addSnackMachineHandler = module.get(AddSnackMachineHandler);
    deleteHandler = module.get(DeleteHeadOfficeHandler);
    balanceChanged = module.get(BalanceChangedHandler);
  });

  beforeEach(async () => {
    await orm.schema.clear();
  });

  afterEach(async () => {
    for (const release of releases.splice(0)) {
      release();
    }
    await Promise.all(running.splice(0));
    vi.resetAllMocks();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await module.close();
  });

  it('should commit the id of a new atm before the atm is created, then list the atm', async () => {
    const { atmIds: listed } = await aHeadOfficeWith(1);
    const storedDuringTheCall: HeadOffice[] = [];
    atmGateway.create.mockImplementationOnce(async () => {
      storedDuringTheCall.push(await storedHeadOffice());
    });

    const { id, number } = await addAtm();

    expect(atmGateway.create.mock.calls).toStrictEqual([[id, 2]]);
    expect(number).toBe(2);
    expect(storedDuringTheCall).toMatchObject([{ atmIds: listed, pendingAtmId: id }]);
    await expect(storedHeadOffice()).resolves.toMatchObject({ atmIds: [...listed, id], pendingAtmId: null });
  });

  it('should go on with the same id and number after a create that timed out', async () => {
    const { atmIds: listed } = await aHeadOfficeWith(1);
    atmGateway.create.mockRejectedValueOnce(new GatewayTimeoutException());
    await expect(addAtm()).rejects.toBeInstanceOf(GatewayTimeoutException);
    await expect(storedHeadOffice()).resolves.toMatchObject({ atmIds: listed });

    await addAtm();

    const [firstTry, secondTry] = atmGateway.create.mock.calls;
    expect(secondTry).toStrictEqual(firstTry);
    await expect(storedHeadOffice()).resolves.toMatchObject({ atmIds: [...listed, firstTry[0]], pendingAtmId: null });
  });

  it('should go on with the same id and number after the atm was created but could not be listed', async () => {
    const { atmIds: listed } = await aHeadOfficeWith(1);
    const save = repository.save.bind(repository);
    vi.spyOn(repository, 'save').mockImplementationOnce(save).mockRejectedValueOnce(new Error('connection lost'));
    await expect(addAtm()).rejects.toThrow('connection lost');
    await expect(storedHeadOffice()).resolves.toMatchObject({ atmIds: listed });

    await addAtm();

    const [firstTry, secondTry] = atmGateway.create.mock.calls;
    expect(secondTry).toStrictEqual(firstTry);
    await expect(storedHeadOffice()).resolves.toMatchObject({ atmIds: [...listed, firstTry[0]], pendingAtmId: null });
  });

  it('should go on with the same snack machine after a create that timed out', async () => {
    const { snackMachineIds: listed } = await aHeadOfficeWith(1);
    snackMachineGateway.create.mockRejectedValueOnce(new GatewayTimeoutException());
    await expect(addSnackMachine()).rejects.toBeInstanceOf(GatewayTimeoutException);
    await expect(storedHeadOffice()).resolves.toMatchObject({ snackMachineIds: listed });

    await addSnackMachine();

    const [firstTry, secondTry] = snackMachineGateway.create.mock.calls;
    expect(secondTry).toStrictEqual(firstTry);
    await expect(storedHeadOffice()).resolves.toMatchObject({
      snackMachineIds: [...listed, firstTry[0]],
      pendingSnackMachineId: null,
    });
  });

  it('should add one atm when two are asked for at the same time', async () => {
    const { atmIds: listed } = await aHeadOfficeWith(1);
    const bothCalled = deferred();
    releases.push(bothCalled.resolve);
    atmGateway.create.mockImplementation(async () => {
      if (atmGateway.create.mock.calls.length === 2) {
        bothCalled.resolve();
      }
      await bothCalled.promise;
    });

    const [first, second] = await Promise.all([addAtm(), addAtm()]);

    expect(second).toStrictEqual(first);
    await expect(storedHeadOffice()).resolves.toMatchObject({ atmIds: [...listed, first.id], pendingAtmId: null });
  });

  it('should refuse an 11th atm that is asked for while the 10th is being stored', async () => {
    await aHeadOfficeWith(9);
    const tenth = await addAtmWithoutCommit();

    const eleventh = inBackground(addAtm());
    await waitUntilBlocked(eleventh);
    tenth.commit();

    await expect(eleventh).rejects.toThrow(new InvalidOperationException('A head office can have at most 10 ATMs'));
    const { atmIds, pendingAtmId } = await storedHeadOffice();
    expect(atmIds).toHaveLength(10);
    expect(pendingAtmId).toBeNull();
    expect(atmGateway.create).toHaveBeenCalledOnce();
  });

  it('should keep every atm when the fee of one of them waits while a new one is stored', async () => {
    const { atmIds: listed } = await aHeadOfficeWith(3);
    const adding = await addAtmWithoutCommit();

    const fee = inBackground(
      balanceChanged.handle(
        new BalanceChangedEvent({
          aggregateId: listed[1],
          aggregateType: AggregateType.Atm,
          payload: { delta: '0.07' },
        }),
      ),
    );
    await waitUntilBlocked(fee);
    adding.commit();
    await Promise.all([adding.done, fee]);

    const [[atmId]] = atmGateway.create.mock.calls;
    const { atmIds, balance } = await storedHeadOffice();
    expect(atmIds).toStrictEqual([...listed, atmId]);
    expect(balance.value).toBe(0.07);
  });

  it('should delete the machines that are still being added together with the head office', async () => {
    const { atmIds, snackMachineIds } = await aHeadOfficeWith(1);
    atmGateway.create.mockRejectedValueOnce(new GatewayTimeoutException());
    snackMachineGateway.create.mockRejectedValueOnce(new GatewayTimeoutException());
    await expect(addAtm()).rejects.toBeInstanceOf(GatewayTimeoutException);
    await expect(addSnackMachine()).rejects.toBeInstanceOf(GatewayTimeoutException);

    await deleteHandler.execute(new DeleteHeadOfficeCommand(headOfficeId));

    const [[pendingAtmId]] = atmGateway.create.mock.calls;
    const [[pendingSnackMachineId]] = snackMachineGateway.create.mock.calls;
    expect(atmGateway.delete.mock.calls).toStrictEqual([atmIds, [pendingAtmId]]);
    expect(snackMachineGateway.delete.mock.calls).toStrictEqual([snackMachineIds, [pendingSnackMachineId]]);
  });
});
