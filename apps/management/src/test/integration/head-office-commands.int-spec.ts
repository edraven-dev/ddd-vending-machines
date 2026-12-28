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
import { managementEnv } from '../../config/management.env';
import { HeadOfficeFactory } from '../../domain/head-office.factory';
import { AtmProtoServiceClient } from '../../infrastructure/grpc/atm-proto-service.client';
import { SnackMachineProtoServiceClient } from '../../infrastructure/grpc/snack-machine-proto-service.client';
import { DatabaseModule } from '../../infrastructure/persistence/database.module';
import HeadOfficeAtmEntity from '../../infrastructure/persistence/head-office-atm.entity';
import HeadOfficeSnackMachineEntity from '../../infrastructure/persistence/head-office-snack-machine.entity';
import HeadOfficeEntity from '../../infrastructure/persistence/head-office.entity';

describe('Creating and deleting head offices against PostgreSQL', () => {
  const id = Id.generate();
  const atmId = Id.generate();
  const snackMachineId = Id.generate();
  const atmClient = {
    createAtm: vi.fn<AtmProtoServiceClient['createAtm']>(async () => undefined),
    deleteAtm: vi.fn<AtmProtoServiceClient['deleteAtm']>(async () => undefined),
  };
  const snackMachineClient = {
    createSnackMachine: vi.fn<SnackMachineProtoServiceClient['createSnackMachine']>(async () => undefined),
    deleteSnackMachine: vi.fn<SnackMachineProtoServiceClient['deleteSnackMachine']>(async () => undefined),
  };
  let module: TestingModule;
  let orm: MikroORM;
  let createHandler: CreateHeadOfficeHandler;
  let deleteHandler: DeleteHeadOfficeHandler;

  const createHeadOffice = () => createHandler.execute(new CreateHeadOfficeCommand(id, atmId, snackMachineId));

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
        { provide: AtmProtoServiceClient, useValue: atmClient },
        { provide: SnackMachineProtoServiceClient, useValue: snackMachineClient },
      ],
    }).compile();
    await module.init();
    orm = module.get(MikroORM);
    createHandler = module.get(CreateHeadOfficeHandler);
    deleteHandler = module.get(DeleteHeadOfficeHandler);
  });

  beforeEach(async () => {
    await orm.schema.clear();
  });

  afterAll(async () => {
    await module.close();
    vi.restoreAllMocks();
  });

  it('should commit the head office with its head-office.created event before its machines are created', async () => {
    const storedDuringTheCall: unknown[] = [];
    atmClient.createAtm.mockImplementationOnce(async () => {
      storedDuringTheCall.push((await storedHeadOffices()).map((headOffice) => headOffice.id));
      storedDuringTheCall.push(await storedEventTypes());
    });

    await createHeadOffice();

    expect(storedDuringTheCall).toStrictEqual([[id.value], [EventType.HeadOfficeCreated]]);
    const [{ expiresAt }] = await storedHeadOffices();
    expect(expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('should store the head office as expired, still with one head-office.created event, if a machine is not created', async () => {
    const error = new ServiceUnavailableException();
    snackMachineClient.createSnackMachine.mockRejectedValueOnce(error);

    await expect(createHeadOffice()).rejects.toBe(error);

    const [{ expiresAt }] = await storedHeadOffices();
    expect(expiresAt.getTime()).toBeLessThanOrEqual(Date.now());
    await expect(storedEventTypes()).resolves.toStrictEqual([EventType.HeadOfficeCreated]);
  });

  it('should delete the head office with the ids of its machines and write its head-office.deleted event', async () => {
    await createHeadOffice();

    await deleteHandler.execute(new DeleteHeadOfficeCommand(id));

    expect(atmClient.deleteAtm.mock.calls).toStrictEqual([[atmId.value]]);
    expect(snackMachineClient.deleteSnackMachine.mock.calls).toStrictEqual([[snackMachineId.value]]);
    await expect(storedHeadOffices()).resolves.toStrictEqual([]);
    await expect(orm.em.fork().count(HeadOfficeAtmEntity)).resolves.toBe(0);
    await expect(orm.em.fork().count(HeadOfficeSnackMachineEntity)).resolves.toBe(0);
    await expect(storedEventTypes()).resolves.toStrictEqual([EventType.HeadOfficeCreated, EventType.HeadOfficeDeleted]);
  });
});
