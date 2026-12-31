import { MikroORM, RequestContext } from '@mikro-orm/core';
import { Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@vending-machines/config';
import { AggregateType, BalanceChangedEvent } from '@vending-machines/events';
import { LoggerModule } from '@vending-machines/logger';
import { Id, InvalidOperationException } from '@vending-machines/shared';
import { AddAtmCommand } from '../../application/commands/add-atm.command';
import { AddAtmHandler } from '../../application/commands/add-atm.handler';
import { DeleteHeadOfficeCommand } from '../../application/commands/delete-head-office.command';
import { DeleteHeadOfficeHandler } from '../../application/commands/delete-head-office.handler';
import { BalanceChangedHandler } from '../../application/events/balance-changed.handler';
import { AtmGateway } from '../../application/ports/atm.gateway';
import { SnackMachineGateway } from '../../application/ports/snack-machine.gateway';
import { managementEnv } from '../../config/management.env';
import { HeadOffice } from '../../domain/head-office';
import { HeadOfficeRepository } from '../../domain/head-office.repository';
import { DatabaseModule } from '../../infrastructure/persistence/database.module';

describe('Adding machines to a head office against PostgreSQL', () => {
  const headOfficeId = Id.generate();
  const atmGateway = {
    create: vi.fn<AtmGateway['create']>(async () => Id.generate()),
    delete: vi.fn<AtmGateway['delete']>(async () => undefined),
  };
  const snackMachineGateway = { delete: async () => undefined };
  let module: TestingModule;
  let orm: MikroORM;
  let repository: HeadOfficeRepository;
  let addAtmHandler: AddAtmHandler;
  let deleteHandler: DeleteHeadOfficeHandler;
  let balanceChanged: BalanceChangedHandler;

  const inRequest = <T>(work: () => Promise<T>): Promise<T> => RequestContext.create(orm.em, work);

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

  const somebodyWaitsForTheLock = () =>
    vi.waitFor(
      async () => {
        const waiting = await orm.em
          .getConnection()
          .execute("select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'");
        expect(waiting).toHaveLength(1);
      },
      { timeout: 10_000, interval: 50 },
    );

  const addAtm = () => addAtmHandler.execute(new AddAtmCommand(headOfficeId));

  /** Its transaction stays open until `other` waits for the lock. */
  const addAtmWhile = async <T>(other: () => Promise<T>): Promise<[Id, PromiseSettledResult<T>]> => {
    let otherResult: Promise<PromiseSettledResult<T>[]> | undefined;
    const save = repository.save.bind(repository);
    vi.spyOn(repository, 'save').mockImplementationOnce(async (headOffice) => {
      await save(headOffice);
      otherResult = Promise.allSettled([other()]);
      await somebodyWaitsForTheLock();
    });
    const id = await addAtm();
    assert(otherResult, 'the head office should have been saved');
    const [result] = await otherResult;
    return [id, result];
  };

  beforeAll(async () => {
    vi.spyOn(Logger, 'log').mockImplementation(() => undefined);
    module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot(managementEnv), LoggerModule, DatabaseModule],
      providers: [
        AddAtmHandler,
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
    deleteHandler = module.get(DeleteHeadOfficeHandler);
    balanceChanged = module.get(BalanceChangedHandler);
  });

  beforeEach(async () => {
    await orm.schema.clear();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  afterAll(async () => {
    await module.close();
    vi.restoreAllMocks();
  });

  it('should refuse an 11th atm that is asked for while the 10th is being stored, and delete it again', async () => {
    const { atmIds: listed } = await aHeadOfficeWith(9);

    const [tenth, eleventh] = await addAtmWhile(addAtm);

    expect(eleventh).toEqual({
      status: 'rejected',
      reason: new InvalidOperationException('A head office can have at most 10 ATMs'),
    });
    await expect(storedHeadOffice()).resolves.toMatchObject({ atmIds: [...listed, tenth] });
    const { value: refused } = await atmGateway.create.mock.results[1].value;
    expect(atmGateway.delete.mock.calls).toEqual([[Id.from(refused)]]);
  });

  it('should also delete an atm that is being stored when the deletion of its head office starts', async () => {
    const { atmIds: listed } = await aHeadOfficeWith(1);

    const [newId] = await addAtmWhile(() => deleteHandler.execute(new DeleteHeadOfficeCommand(headOfficeId)));

    expect(atmGateway.delete.mock.calls).toEqual([...listed, newId].map((id) => [id]));
  });

  it('should keep every atm when the fee of one of them waits while a new one is stored', async () => {
    const { atmIds: listed } = await aHeadOfficeWith(3);
    const fee = new BalanceChangedEvent({
      aggregateId: listed[1],
      aggregateType: AggregateType.Atm,
      payload: { delta: '0.07' },
    });

    const [newId, applied] = await addAtmWhile(() => balanceChanged.handle(fee));

    expect(applied.status).toBe('fulfilled');
    const { atmIds, balance } = await storedHeadOffice();
    expect(atmIds).toEqual([...listed, newId]);
    expect(balance.value).toBe(0.07);
  });
});
