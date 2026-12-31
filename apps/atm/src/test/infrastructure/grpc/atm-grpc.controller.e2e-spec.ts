import { type Client, status } from '@grpc/grpc-js';
import { INestApplication } from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import { ClientGrpcProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import { Test } from '@nestjs/testing';
import { ConfigModule, ConfigService } from '@vending-machines/config';
import type { AtmProtoService, LoadMoneyRequest } from '@vending-machines/proto';
import { Id, Money } from '@vending-machines/shared';
import { EntityAlreadyExistsException, EntityNotFoundException } from '@vending-machines/shared/application';
import { connectGrpcMicroservice } from '@vending-machines/shared/nest';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { lastValueFrom, type Observable } from 'rxjs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AtmService } from '../../../application/atm.service';
import { CreateAtmCommand } from '../../../application/commands/create-atm.command';
import { DeleteAtmCommand } from '../../../application/commands/delete-atm.command';
import { type AtmEnv, atmEnv } from '../../../config/atm.env';
import { AtmGrpcController } from '../../../infrastructure/grpc/atm-grpc.controller';

const protoDir = dirname(createRequire(import.meta.url).resolve('@vending-machines/proto/package.json'));

const grpcOptionsOf = (app: INestApplication) => ({
  package: 'atm',
  protoPath: join(protoDir, 'src/lib/atm/atm.proto'),
  url: app.get<ConfigService<AtmEnv, true>>(ConfigService).get('GRPC_URL', { infer: true }),
});

const deferred = () => {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((onResolve) => {
    resolve = onResolve;
  });
  return { promise, resolve };
};

describe('AtmGrpcController - e2e', () => {
  const commandBusMock = { execute: vi.fn<CommandBus['execute']>() };
  const atmServiceMock = { loadMoney: vi.fn<AtmService['loadMoney']>() };

  let app: INestApplication;
  let grpcClient: ClientGrpcProxy;
  let atmProtoService: AtmProtoService;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot(atmEnv)],
      controllers: [AtmGrpcController],
      providers: [
        { provide: CommandBus, useValue: commandBusMock },
        { provide: AtmService, useValue: atmServiceMock },
      ],
    }).compile();

    app = module.createNestApplication();
    const grpcOptions = grpcOptionsOf(app);
    connectGrpcMicroservice(app, grpcOptions);
    await app.init();
    await app.startAllMicroservices();

    grpcClient = ClientProxyFactory.create({ transport: Transport.GRPC, options: grpcOptions });
    atmProtoService = grpcClient.getService<AtmProtoService>('AtmProtoService');
  });

  afterAll(async () => {
    grpcClient.close();
    await app.close();
  });

  describe('gRPC LoadMoney', () => {
    it('should load money with the operation id', async () => {
      const id = Id.generate();
      const operationId = Id.generate();

      await lastValueFrom(
        atmProtoService.loadMoney({ id: id.value, money: [1, 1, 1, 1, 1, 1], operationId: operationId.value }),
      );

      expect(atmServiceMock.loadMoney).toHaveBeenCalledExactlyOnceWith(id, new Money(1, 1, 1, 1, 1, 1), operationId);
    });

    it('should fail with INVALID_ARGUMENT when id is not a valid uuid', async () => {
      await expect(
        lastValueFrom(
          atmProtoService.loadMoney({
            id: 'not-valid-uuid',
            money: [1, 1, 1, 1, 1, 1],
            operationId: Id.generate().value,
          }),
        ),
      ).rejects.toMatchObject({ code: status.INVALID_ARGUMENT, details: 'id: Invalid UUID' });

      expect(atmServiceMock.loadMoney).not.toHaveBeenCalled();
    });

    it('should fail with INVALID_ARGUMENT when a client that does not know the operation id calls', async () => {
      const withoutOperationId = grpcClient.getService<{
        loadMoney(request: Omit<LoadMoneyRequest, 'operationId'>): Observable<object>;
      }>('AtmProtoService');

      await expect(
        lastValueFrom(withoutOperationId.loadMoney({ id: Id.generate().value, money: [1, 1, 1, 1, 1, 1] })),
      ).rejects.toMatchObject({
        code: status.INVALID_ARGUMENT,
        details: 'operationId: Invalid input: expected string, received undefined',
      });

      expect(atmServiceMock.loadMoney).not.toHaveBeenCalled();
    });

    it.each([
      { operationId: '', kind: 'empty' },
      { operationId: 'not-valid-uuid', kind: 'not a uuid' },
      { operationId: randomUUID(), kind: 'a uuid v4' },
    ])('should fail with INVALID_ARGUMENT when the operation id is $kind', async ({ operationId }) => {
      await expect(
        lastValueFrom(atmProtoService.loadMoney({ id: Id.generate().value, money: [1, 1, 1, 1, 1, 1], operationId })),
      ).rejects.toMatchObject({ code: status.INVALID_ARGUMENT, details: 'operationId: Invalid UUID' });

      expect(atmServiceMock.loadMoney).not.toHaveBeenCalled();
    });

    it('should fail with NOT_FOUND when the ATM does not exist', async () => {
      const id = Id.generate().value;
      atmServiceMock.loadMoney.mockRejectedValueOnce(new EntityNotFoundException(`Atm with id ${id} not found`));

      await expect(
        lastValueFrom(atmProtoService.loadMoney({ id, money: [1, 1, 1, 1, 1, 1], operationId: Id.generate().value })),
      ).rejects.toMatchObject({
        code: status.NOT_FOUND,
        details: `Atm with id ${id} not found`,
      });
    });

    it('should fail with FAILED_PRECONDITION when the domain rejects the money', async () => {
      await expect(
        lastValueFrom(
          atmProtoService.loadMoney({
            id: Id.generate().value,
            money: [-1, 0, 0, 0, 0, 0],
            operationId: Id.generate().value,
          }),
        ),
      ).rejects.toMatchObject({ code: status.FAILED_PRECONDITION, details: 'Money components cannot be negative' });
    });
  });

  describe('gRPC CreateAtm', () => {
    it('should execute CreateAtmCommand', async () => {
      const id = Id.generate();

      await lastValueFrom(atmProtoService.createAtm({ id: id.value, number: 2 }));

      expect(commandBusMock.execute.mock.lastCall).toStrictEqual([new CreateAtmCommand(id, 2)]);
    });

    it('should fail with INVALID_ARGUMENT when id is not a valid uuid', async () => {
      await expect(lastValueFrom(atmProtoService.createAtm({ id: 'not-valid-uuid', number: 1 }))).rejects.toMatchObject(
        { code: status.INVALID_ARGUMENT, details: 'id: Invalid UUID' },
      );

      expect(commandBusMock.execute).not.toHaveBeenCalled();
    });

    it('should fail with INVALID_ARGUMENT when the number is 0, as it is when a caller leaves it out', async () => {
      await expect(
        lastValueFrom(atmProtoService.createAtm({ id: Id.generate().value, number: 0 })),
      ).rejects.toMatchObject({
        code: status.INVALID_ARGUMENT,
        details: expect.stringMatching(/^number: /),
      });

      expect(commandBusMock.execute).not.toHaveBeenCalled();
    });

    it('should fail with ALREADY_EXISTS when the ATM already exists', async () => {
      const id = Id.generate().value;
      commandBusMock.execute.mockRejectedValueOnce(
        new EntityAlreadyExistsException(`Atm with id ${id} already exists`),
      );

      await expect(lastValueFrom(atmProtoService.createAtm({ id, number: 1 }))).rejects.toMatchObject({
        code: status.ALREADY_EXISTS,
        details: `Atm with id ${id} already exists`,
      });
    });
  });

  describe('gRPC DeleteAtm', () => {
    it('should execute DeleteAtmCommand', async () => {
      const id = Id.generate();

      await lastValueFrom(atmProtoService.deleteAtm({ id: id.value }));

      expect(commandBusMock.execute.mock.lastCall).toStrictEqual([new DeleteAtmCommand(id)]);
    });

    it('should fail with INVALID_ARGUMENT when id is not a valid uuid', async () => {
      await expect(lastValueFrom(atmProtoService.deleteAtm({ id: 'not-valid-uuid' }))).rejects.toMatchObject({
        code: status.INVALID_ARGUMENT,
        details: 'id: Invalid UUID',
      });

      expect(commandBusMock.execute).not.toHaveBeenCalled();
    });
  });
});

describe('AtmGrpcController - e2e - closing the app', () => {
  const atmServiceMock = { loadMoney: vi.fn<AtmService['loadMoney']>() };
  const request: LoadMoneyRequest = {
    id: Id.generate().value,
    money: [1, 1, 1, 1, 1, 1],
    operationId: Id.generate().value,
  };

  let app: INestApplication;
  let grpcClient: ClientGrpcProxy;
  let atmProtoService: AtmProtoService;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot(atmEnv)],
      controllers: [AtmGrpcController],
      providers: [
        { provide: CommandBus, useValue: { execute: vi.fn<CommandBus['execute']>() } },
        { provide: AtmService, useValue: atmServiceMock },
      ],
    }).compile();

    app = module.createNestApplication();
    const grpcOptions = grpcOptionsOf(app);
    connectGrpcMicroservice(app, grpcOptions);
    await app.init();
    await app.startAllMicroservices();

    grpcClient = ClientProxyFactory.create({ transport: Transport.GRPC, options: grpcOptions });
    atmProtoService = grpcClient.getService<AtmProtoService>('AtmProtoService');
    await new Promise<void>((resolve, reject) => {
      grpcClient
        .getClientByServiceName<Client>('AtmProtoService')
        .waitForReady(Date.now() + 5_000, (error) => (error ? reject(error) : resolve()));
    });
  });

  afterEach(async () => {
    grpcClient.close();
    await app.close();
  });

  it('should answer a call in flight before the app finishes closing', async () => {
    const answer = deferred();
    atmServiceMock.loadMoney.mockReturnValueOnce(answer.promise);
    const settled: string[] = [];
    const call = lastValueFrom(atmProtoService.loadMoney(request)).then(() => {
      settled.push('call answered');
    });
    await vi.waitFor(() => expect(atmServiceMock.loadMoney).toHaveBeenCalledOnce(), { timeout: 5_000 });
    const closeMicroservice = vi.spyOn(app.getMicroservices()[0], 'close');

    const closing = app.close().then(() => {
      settled.push('app closed');
    });
    await vi.waitFor(() => expect(closeMicroservice).toHaveBeenCalledOnce(), { timeout: 5_000 });
    answer.resolve();

    await call;
    await closing;
    expect(settled).toStrictEqual(['call answered', 'app closed']);
  });

  it('should finish closing at the deadline of a call that never answers', async () => {
    atmServiceMock.loadMoney.mockReturnValueOnce(deferred().promise);
    const failure = lastValueFrom(atmProtoService.loadMoney(request, { deadline: Date.now() + 300 })).catch(
      (error: unknown) => error,
    );
    await vi.waitFor(() => expect(atmServiceMock.loadMoney).toHaveBeenCalledOnce(), { timeout: 5_000 });
    const closeStarted = performance.now();

    await app.close();

    expect(performance.now() - closeStarted).toBeLessThan(2_000);
    await expect(failure).resolves.toMatchObject({ code: status.DEADLINE_EXCEEDED });
  });
});
