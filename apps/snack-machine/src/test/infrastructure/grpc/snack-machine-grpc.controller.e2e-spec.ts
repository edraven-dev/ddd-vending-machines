import { status } from '@grpc/grpc-js';
import { INestApplication } from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import { ClientGrpcProxy, ClientProxyFactory, Transport } from '@nestjs/microservices';
import { Test } from '@nestjs/testing';
import { ConfigModule, ConfigService } from '@vending-machines/config';
import type { SnackMachineProtoService } from '@vending-machines/proto';
import { Id, InvalidOperationException, Money } from '@vending-machines/shared';
import { EntityAlreadyExistsException, EntityNotFoundException } from '@vending-machines/shared/application';
import { connectGrpcMicroservice } from '@vending-machines/shared/nest';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { lastValueFrom } from 'rxjs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CreateSnackMachineCommand } from '../../../application/commands/create-snack-machine.command';
import { DeleteSnackMachineCommand } from '../../../application/commands/delete-snack-machine.command';
import { SnackMachineService } from '../../../application/snack-machine.service';
import { type SnackMachineEnv, snackMachineEnv } from '../../../config/snack-machine.env';
import { SnackMachineGrpcController } from '../../../infrastructure/grpc/snack-machine-grpc.controller';

describe('SnackMachineGrpcController - e2e', () => {
  const commandBusMock = { execute: vi.fn<CommandBus['execute']>() };
  const snackMachineServiceMock = { unloadMoney: vi.fn<SnackMachineService['unloadMoney']>() };
  const protoDir = dirname(createRequire(import.meta.url).resolve('@vending-machines/proto/package.json'));

  let app: INestApplication;
  let grpcClient: ClientGrpcProxy;
  let snackMachineProtoService: SnackMachineProtoService;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot(snackMachineEnv)],
      controllers: [SnackMachineGrpcController],
      providers: [
        { provide: CommandBus, useValue: commandBusMock },
        { provide: SnackMachineService, useValue: snackMachineServiceMock },
      ],
    }).compile();

    app = module.createNestApplication();
    const grpcOptions = {
      package: 'snack_machine',
      protoPath: join(protoDir, 'src/lib/snack-machine/snack-machine.proto'),
      url: app.get<ConfigService<SnackMachineEnv, true>>(ConfigService).get('GRPC_URL', { infer: true }),
    };
    connectGrpcMicroservice(app, grpcOptions);
    await app.init();
    await app.startAllMicroservices();

    grpcClient = ClientProxyFactory.create({ transport: Transport.GRPC, options: grpcOptions });
    snackMachineProtoService = grpcClient.getService<SnackMachineProtoService>('SnackMachineProtoService');
  });

  afterAll(async () => {
    grpcClient.close();
    await app.close();
  });

  describe('gRPC UnloadMoney', () => {
    it('should unload money under the operation id', async () => {
      const id = Id.generate();
      const operationId = Id.generate();
      snackMachineServiceMock.unloadMoney.mockResolvedValueOnce(new Money(1, 2, 3, 4, 5, 6));

      const result = await lastValueFrom(
        snackMachineProtoService.unloadMoney({ id: id.value, operationId: operationId.value }),
      );

      expect(result).toEqual({ money: [1, 2, 3, 4, 5, 6] });
      expect(snackMachineServiceMock.unloadMoney.mock.calls).toStrictEqual([[id, operationId]]);
    });

    it('should fail with INVALID_ARGUMENT when id is not a valid uuid', async () => {
      await expect(
        lastValueFrom(snackMachineProtoService.unloadMoney({ id: 'not-valid-uuid', operationId: Id.generate().value })),
      ).rejects.toMatchObject({ code: status.INVALID_ARGUMENT, details: 'id: Invalid UUID' });

      expect(snackMachineServiceMock.unloadMoney).not.toHaveBeenCalled();
    });

    it('should fail with INVALID_ARGUMENT when the operation id is missing', async () => {
      const request = { id: Id.generate().value, operationId: Id.generate().value };
      Reflect.deleteProperty(request, 'operationId');

      await expect(lastValueFrom(snackMachineProtoService.unloadMoney(request))).rejects.toMatchObject({
        code: status.INVALID_ARGUMENT,
        details: 'operationId: Invalid input: expected string, received undefined',
      });

      expect(snackMachineServiceMock.unloadMoney).not.toHaveBeenCalled();
    });

    it('should fail with INVALID_ARGUMENT when the operation id is empty', async () => {
      await expect(
        lastValueFrom(snackMachineProtoService.unloadMoney({ id: Id.generate().value, operationId: '' })),
      ).rejects.toMatchObject({ code: status.INVALID_ARGUMENT, details: 'operationId: Invalid UUID' });

      expect(snackMachineServiceMock.unloadMoney).not.toHaveBeenCalled();
    });

    it('should fail with INVALID_ARGUMENT when the operation id is not a valid uuid', async () => {
      await expect(
        lastValueFrom(snackMachineProtoService.unloadMoney({ id: Id.generate().value, operationId: 'not-valid-uuid' })),
      ).rejects.toMatchObject({ code: status.INVALID_ARGUMENT, details: 'operationId: Invalid UUID' });

      expect(snackMachineServiceMock.unloadMoney).not.toHaveBeenCalled();
    });

    it('should fail with NOT_FOUND when the snack machine does not exist', async () => {
      const id = Id.generate().value;
      snackMachineServiceMock.unloadMoney.mockRejectedValueOnce(
        new EntityNotFoundException(`Snack machine with id ${id} not found`),
      );

      await expect(
        lastValueFrom(snackMachineProtoService.unloadMoney({ id, operationId: Id.generate().value })),
      ).rejects.toMatchObject({
        code: status.NOT_FOUND,
        details: `Snack machine with id ${id} not found`,
      });
    });

    it('should fail with FAILED_PRECONDITION when the domain rejects the operation', async () => {
      const message = 'Cannot unload money during transaction';
      snackMachineServiceMock.unloadMoney.mockRejectedValueOnce(new InvalidOperationException(message));

      await expect(
        lastValueFrom(
          snackMachineProtoService.unloadMoney({ id: Id.generate().value, operationId: Id.generate().value }),
        ),
      ).rejects.toMatchObject({
        code: status.FAILED_PRECONDITION,
        details: message,
      });
    });
  });

  describe('gRPC CreateSnackMachine', () => {
    it('should execute CreateSnackMachineCommand', async () => {
      const id = Id.generate();

      await lastValueFrom(snackMachineProtoService.createSnackMachine({ id: id.value, number: 2 }));

      expect(commandBusMock.execute.mock.lastCall).toStrictEqual([new CreateSnackMachineCommand(id, 2)]);
    });

    it('should fail with INVALID_ARGUMENT when id is not a valid uuid', async () => {
      await expect(
        lastValueFrom(snackMachineProtoService.createSnackMachine({ id: 'not-valid-uuid', number: 1 })),
      ).rejects.toMatchObject({ code: status.INVALID_ARGUMENT, details: 'id: Invalid UUID' });

      expect(commandBusMock.execute).not.toHaveBeenCalled();
    });

    it('should fail with INVALID_ARGUMENT when the number is 0, as it is when a caller leaves it out', async () => {
      await expect(
        lastValueFrom(snackMachineProtoService.createSnackMachine({ id: Id.generate().value, number: 0 })),
      ).rejects.toMatchObject({
        code: status.INVALID_ARGUMENT,
        details: expect.stringMatching(/^number: /),
      });

      expect(commandBusMock.execute).not.toHaveBeenCalled();
    });

    it('should fail with ALREADY_EXISTS when the snack machine already exists', async () => {
      const id = Id.generate().value;
      commandBusMock.execute.mockRejectedValueOnce(
        new EntityAlreadyExistsException(`Snack machine with id ${id} already exists`),
      );

      await expect(lastValueFrom(snackMachineProtoService.createSnackMachine({ id, number: 1 }))).rejects.toMatchObject(
        {
          code: status.ALREADY_EXISTS,
          details: `Snack machine with id ${id} already exists`,
        },
      );
    });
  });

  describe('gRPC DeleteSnackMachine', () => {
    it('should execute DeleteSnackMachineCommand', async () => {
      const id = Id.generate();

      await lastValueFrom(snackMachineProtoService.deleteSnackMachine({ id: id.value }));

      expect(commandBusMock.execute.mock.lastCall).toStrictEqual([new DeleteSnackMachineCommand(id)]);
    });

    it('should fail with INVALID_ARGUMENT when id is not a valid uuid', async () => {
      await expect(
        lastValueFrom(snackMachineProtoService.deleteSnackMachine({ id: 'not-valid-uuid' })),
      ).rejects.toMatchObject({ code: status.INVALID_ARGUMENT, details: 'id: Invalid UUID' });

      expect(commandBusMock.execute).not.toHaveBeenCalled();
    });
  });
});
