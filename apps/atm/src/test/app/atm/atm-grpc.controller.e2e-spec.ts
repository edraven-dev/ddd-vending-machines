import { status } from '@grpc/grpc-js';
import { ConflictException, INestApplication, NotFoundException } from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import { ClientGrpcProxy, ClientProxyFactory, MicroserviceOptions, Transport } from '@nestjs/microservices';
import { Test } from '@nestjs/testing';
import type { AtmProtoService } from '@vending-machines/proto';
import {
  HttpExceptionFilterProvider,
  Id,
  InvalidOperationExceptionFilterProvider,
  Money,
  ValidationProvider,
} from '@vending-machines/shared';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { lastValueFrom } from 'rxjs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AtmGrpcController } from '../../../app/atm/atm-grpc.controller';
import { AtmService } from '../../../app/atm/atm.service';
import { CreateAtmCommand } from '../../../app/atm/commands/impl/create-atm.command';
import { DeleteAtmCommand } from '../../../app/atm/commands/impl/delete-atm.command';

describe('AtmGrpcController - e2e', () => {
  const commandBusMock = { execute: vi.fn<CommandBus['execute']>() };
  const atmServiceMock = { loadMoney: vi.fn<AtmService['loadMoney']>() };
  const protoDir = dirname(createRequire(import.meta.url).resolve('@vending-machines/proto/package.json'));
  const grpcOptions = { package: 'atm', protoPath: join(protoDir, 'src/lib/atm/atm.proto'), url: 'localhost:40151' };

  let app: INestApplication;
  let grpcClient: ClientGrpcProxy;
  let atmProtoService: AtmProtoService;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [AtmGrpcController],
      providers: [
        ValidationProvider,
        InvalidOperationExceptionFilterProvider,
        HttpExceptionFilterProvider,
        { provide: CommandBus, useValue: commandBusMock },
        { provide: AtmService, useValue: atmServiceMock },
      ],
    }).compile();

    app = module.createNestApplication();
    app.connectMicroservice<MicroserviceOptions>(
      { transport: Transport.GRPC, options: grpcOptions },
      { inheritAppConfig: true },
    );
    await app.startAllMicroservices();
    await app.init();

    grpcClient = ClientProxyFactory.create({ transport: Transport.GRPC, options: grpcOptions });
    atmProtoService = grpcClient.getService<AtmProtoService>('AtmProtoService');
  });

  afterAll(async () => {
    grpcClient.close();
    await app.close();
  });

  describe('gRPC LoadMoney', () => {
    it('should load money', async () => {
      const id = Id.generate();

      await lastValueFrom(atmProtoService.loadMoney({ id: id.value, money: [1, 1, 1, 1, 1, 1] }));

      expect(atmServiceMock.loadMoney).toHaveBeenCalledWith(id, new Money(1, 1, 1, 1, 1, 1));
    });

    it('should fail with INVALID_ARGUMENT when id is not a valid uuid', async () => {
      await expect(
        lastValueFrom(atmProtoService.loadMoney({ id: 'not-valid-uuid', money: [1, 1, 1, 1, 1, 1] })),
      ).rejects.toMatchObject({ code: status.INVALID_ARGUMENT, details: 'id: Invalid UUID' });

      expect(atmServiceMock.loadMoney).not.toHaveBeenCalled();
    });

    it('should fail with NOT_FOUND when the ATM does not exist', async () => {
      const id = Id.generate().value;
      atmServiceMock.loadMoney.mockRejectedValueOnce(new NotFoundException(`Atm with id ${id} not found`));

      await expect(lastValueFrom(atmProtoService.loadMoney({ id, money: [1, 1, 1, 1, 1, 1] }))).rejects.toMatchObject({
        code: status.NOT_FOUND,
        details: `Atm with id ${id} not found`,
      });
    });

    it('should fail with FAILED_PRECONDITION when the domain rejects the money', async () => {
      await expect(
        lastValueFrom(atmProtoService.loadMoney({ id: Id.generate().value, money: [-1, 0, 0, 0, 0, 0] })),
      ).rejects.toMatchObject({ code: status.FAILED_PRECONDITION, details: 'Money components cannot be negative' });
    });
  });

  describe('gRPC CreateAtm', () => {
    it('should execute CreateAtmCommand', async () => {
      const id = Id.generate();

      await lastValueFrom(atmProtoService.createAtm({ id: id.value }));

      expect(commandBusMock.execute.mock.lastCall).toStrictEqual([new CreateAtmCommand(id)]);
    });

    it('should fail with INVALID_ARGUMENT when id is not a valid uuid', async () => {
      await expect(lastValueFrom(atmProtoService.createAtm({ id: 'not-valid-uuid' }))).rejects.toMatchObject({
        code: status.INVALID_ARGUMENT,
        details: 'id: Invalid UUID',
      });

      expect(commandBusMock.execute).not.toHaveBeenCalled();
    });

    it('should fail with ALREADY_EXISTS when the ATM already exists', async () => {
      const id = Id.generate().value;
      commandBusMock.execute.mockRejectedValueOnce(new ConflictException(`Atm with id ${id} already exists`));

      await expect(lastValueFrom(atmProtoService.createAtm({ id }))).rejects.toMatchObject({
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
