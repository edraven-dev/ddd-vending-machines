import { MikroORM } from '@mikro-orm/core';
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@vending-machines/config';
import { EventType } from '@vending-machines/events';
import { OutboxEntity } from '@vending-machines/events/outbox';
import { LoggerModule } from '@vending-machines/logger';
import { Id } from '@vending-machines/shared';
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

  it('should store the head office with its events once both machines are created', async () => {
    const storedDuringTheCall: HeadOfficeEntity[] = [];
    snackMachineGateway.create.mockImplementationOnce(async () => {
      storedDuringTheCall.push(...(await storedHeadOffices()));
      return snackMachineId;
    });

    const { id } = await createHandler.execute();

    expect(storedDuringTheCall).toEqual([]);
    await expect(storedHeadOffices()).resolves.toMatchObject([{ id: id.value }]);
    await expect(storedEventTypes()).resolves.toStrictEqual([
      EventType.HeadOfficeCreated,
      EventType.AtmAdded,
      EventType.SnackMachineAdded,
    ]);
  });

  it('should store nothing if a machine is not created', async () => {
    const error = new ServiceUnavailableException();
    snackMachineGateway.create.mockRejectedValueOnce(error);

    await expect(createHandler.execute()).rejects.toBe(error);

    await expect(storedHeadOffices()).resolves.toEqual([]);
    await expect(storedEventTypes()).resolves.toEqual([]);
  });

  it('should delete the head office with the ids of its machines and write its head-office.deleted event', async () => {
    const { id } = await createHandler.execute();

    await deleteHandler.execute(new DeleteHeadOfficeCommand(id));

    expect(atmGateway.delete.mock.calls).toStrictEqual([[atmId]]);
    expect(snackMachineGateway.delete.mock.calls).toStrictEqual([[snackMachineId]]);
    await expect(storedHeadOffices()).resolves.toStrictEqual([]);
    await expect(orm.em.fork().count(HeadOfficeAtmEntity)).resolves.toBe(0);
    await expect(orm.em.fork().count(HeadOfficeSnackMachineEntity)).resolves.toBe(0);
    expect((await storedEventTypes()).at(-1)).toBe(EventType.HeadOfficeDeleted);
  });
});
