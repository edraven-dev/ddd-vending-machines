import { MikroORM } from '@mikro-orm/core';
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@vending-machines/config';
import { EventType } from '@vending-machines/events';
import { OutboxEntity } from '@vending-machines/events/outbox';
import { LoggerModule } from '@vending-machines/logger';
import { Id } from '@vending-machines/shared';
import { CreateHeadOfficeCommand } from '../../application/commands/create-head-office.command';
import { CreateHeadOfficeHandler } from '../../application/commands/create-head-office.handler';
import { DeleteHeadOfficeCommand } from '../../application/commands/delete-head-office.command';
import { DeleteHeadOfficeHandler } from '../../application/commands/delete-head-office.handler';
import { AtmGateway } from '../../application/ports/atm.gateway';
import { SnackMachineGateway } from '../../application/ports/snack-machine.gateway';
import { managementEnv } from '../../config/management.env';
import { HeadOfficeFactory } from '../../domain/head-office.factory';
import { DatabaseModule } from '../../infrastructure/persistence/database.module';
import HeadOfficeAtmEntity from '../../infrastructure/persistence/head-office-atm.entity';
import HeadOfficeSnackMachineEntity from '../../infrastructure/persistence/head-office-snack-machine.entity';
import HeadOfficeEntity from '../../infrastructure/persistence/head-office.entity';

describe('Creating and deleting head offices against PostgreSQL', () => {
  const id = Id.generate();
  const atmId = Id.generate();
  const snackMachineId = Id.generate();
  const atmGateway = {
    create: vi.fn<AtmGateway['create']>(async () => atmId),
    delete: vi.fn<AtmGateway['delete']>(async () => undefined),
  };
  const snackMachineGateway = {
    create: vi.fn<SnackMachineGateway['create']>(async () => snackMachineId),
    delete: vi.fn<SnackMachineGateway['delete']>(async () => undefined),
  };
  let module: TestingModule;
  let orm: MikroORM;
  let createHandler: CreateHeadOfficeHandler;
  let deleteHandler: DeleteHeadOfficeHandler;

  const createHeadOffice = () => createHandler.execute(new CreateHeadOfficeCommand(id));

  const storedHeadOffices = (): Promise<HeadOfficeEntity[]> => orm.em.fork().find(HeadOfficeEntity, {});

  const storedEventTypes = async (): Promise<string[]> =>
    (await orm.em.fork().find(OutboxEntity, {}, { orderBy: { position: 'asc' } })).map(({ eventType }) => eventType);

  beforeAll(async () => {
    vi.spyOn(Logger, 'log').mockImplementation(() => undefined);
    module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot(managementEnv), LoggerModule, DatabaseModule],
      providers: [
        CreateHeadOfficeHandler,
        DeleteHeadOfficeHandler,
        HeadOfficeFactory,
        { provide: AtmGateway, useValue: atmGateway },
        { provide: SnackMachineGateway, useValue: snackMachineGateway },
      ],
    }).compile();
    await module.init();
    orm = module.get(MikroORM);
    createHandler = module.get(CreateHeadOfficeHandler);
    deleteHandler = module.get(DeleteHeadOfficeHandler);
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    await orm.schema.clear();
  });

  afterAll(async () => {
    await module.close();
    vi.restoreAllMocks();
  });

  it('should commit the head office with its head-office.created event before its machines are created', async () => {
    const storedDuringTheCall: unknown[] = [];
    atmGateway.create.mockImplementationOnce(async () => {
      storedDuringTheCall.push((await storedHeadOffices()).map((headOffice) => headOffice.id));
      storedDuringTheCall.push(await storedEventTypes());
      return atmId;
    });

    await createHeadOffice();

    expect(storedDuringTheCall).toStrictEqual([[id.value], [EventType.HeadOfficeCreated]]);
    const [{ expiresAt }] = await storedHeadOffices();
    expect(expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('should store the head office as expired, still with one head-office.created event, if a machine is not created', async () => {
    const error = new ServiceUnavailableException();
    snackMachineGateway.create.mockRejectedValueOnce(error);

    await expect(createHeadOffice()).rejects.toBe(error);

    const [{ expiresAt }] = await storedHeadOffices();
    expect(expiresAt.getTime()).toBeLessThanOrEqual(Date.now());
    await expect(storedEventTypes()).resolves.toStrictEqual([EventType.HeadOfficeCreated]);
  });

  it('should delete both machines of a head office that failed to be created', async () => {
    snackMachineGateway.create.mockRejectedValueOnce(new ServiceUnavailableException());
    await expect(createHeadOffice()).rejects.toBeInstanceOf(ServiceUnavailableException);

    await deleteHandler.execute(new DeleteHeadOfficeCommand(id));

    expect(atmGateway.delete.mock.calls).toStrictEqual([[atmId]]);
    expect(snackMachineGateway.delete.mock.calls).toStrictEqual([[snackMachineId]]);
  });

  it('should delete the head office with the ids of its machines and write its head-office.deleted event', async () => {
    await createHeadOffice();

    await deleteHandler.execute(new DeleteHeadOfficeCommand(id));

    expect(atmGateway.delete.mock.calls).toStrictEqual([[atmId]]);
    expect(snackMachineGateway.delete.mock.calls).toStrictEqual([[snackMachineId]]);
    await expect(storedHeadOffices()).resolves.toStrictEqual([]);
    await expect(orm.em.fork().count(HeadOfficeAtmEntity)).resolves.toBe(0);
    await expect(orm.em.fork().count(HeadOfficeSnackMachineEntity)).resolves.toBe(0);
    await expect(storedEventTypes()).resolves.toStrictEqual([EventType.HeadOfficeCreated, EventType.HeadOfficeDeleted]);
  });
});
