import { status } from '@grpc/grpc-js';
import { GatewayTimeoutException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@vending-machines/config';
import { LoggerModule } from '@vending-machines/logger';
import type { SnackMachineProtoService } from '@vending-machines/proto';
import { InvalidOperationException } from '@vending-machines/shared';
import { EntityNotFoundException } from '@vending-machines/shared/application';
import { UnloadMoneyDto } from '@vending-machines/shared/nest';
import { randomUUID, randomUUIDv7 } from 'crypto';
import { of, throwError } from 'rxjs';
import {
  SNACK_MACHINE_PROTO_SERVICE,
  SnackMachineProtoServiceClient,
} from '../../../infrastructure/grpc/snack-machine-proto-service.client';

describe('SnackMachineProtoServiceClient', () => {
  const deadlineMs = 5_000;
  const now = new Date('2026-12-10T12:00:00.000Z').getTime();
  const dto: UnloadMoneyDto = { money: [1, 1, 1, 1, 1, 1] };
  const service = {
    unloadMoney: vi.fn<SnackMachineProtoService['unloadMoney']>(() => of(dto)),
    createSnackMachine: vi.fn<SnackMachineProtoService['createSnackMachine']>(() => of(void 0)),
    deleteSnackMachine: vi.fn<SnackMachineProtoService['deleteSnackMachine']>(() => of(void 0)),
  };
  const deadlineExceeded = { code: status.DEADLINE_EXCEEDED, details: 'Deadline exceeded after 5.001s' };
  let protoClient: SnackMachineProtoServiceClient;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [LoggerModule],
      providers: [
        SnackMachineProtoServiceClient,
        { provide: SNACK_MACHINE_PROTO_SERVICE, useValue: service },
        { provide: ConfigService, useValue: new ConfigService({ GRPC_DEADLINE_MS: deadlineMs }) },
      ],
    }).compile();

    protoClient = module.get<SnackMachineProtoServiceClient>(SnackMachineProtoServiceClient);
  });

  beforeEach(() => {
    vi.useFakeTimers({ now });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  describe('#unloadMoney', () => {
    it('should send the snack machine id and the operation id, with a deadline 5 s from now', async () => {
      const id = randomUUID();
      const operationId = randomUUIDv7();

      await protoClient.unloadMoney(id, operationId);

      expect(service.unloadMoney.mock.calls).toStrictEqual([[{ id, operationId }, { deadline: now + deadlineMs }]]);
    });

    it('should give every call a deadline of its own', async () => {
      const id = randomUUID();
      const operationId = randomUUIDv7();

      await protoClient.unloadMoney(id, operationId);
      vi.advanceTimersByTime(60_000);
      await protoClient.unloadMoney(id, operationId);

      expect(service.unloadMoney.mock.calls).toStrictEqual([
        [{ id, operationId }, { deadline: now + deadlineMs }],
        [{ id, operationId }, { deadline: now + 60_000 + deadlineMs }],
      ]);
    });

    it('should return dto', async () => {
      const result = await protoClient.unloadMoney(randomUUID(), randomUUIDv7());

      expect(result).toEqual(dto);
    });

    it('should rethrow DEADLINE_EXCEEDED as GatewayTimeoutException', async () => {
      const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      service.unloadMoney.mockReturnValueOnce(throwError(() => deadlineExceeded));

      await expect(protoClient.unloadMoney(randomUUID(), randomUUIDv7())).rejects.toBeInstanceOf(
        GatewayTimeoutException,
      );

      expect(warn).toHaveBeenCalledWith(
        'DEADLINE_EXCEEDED: Deadline exceeded after 5.001s',
        'SnackMachineProtoServiceClient',
      );
    });

    it('should rethrow FAILED_PRECONDITION as InvalidOperationException', async () => {
      const details = 'Cannot unload money during transaction';
      service.unloadMoney.mockReturnValueOnce(throwError(() => ({ code: status.FAILED_PRECONDITION, details })));

      const result = protoClient.unloadMoney(randomUUID(), randomUUIDv7());

      await expect(result).rejects.toBeInstanceOf(InvalidOperationException);
      await expect(result).rejects.toThrow(details);
    });

    it('should rethrow NOT_FOUND as EntityNotFoundException', async () => {
      const id = randomUUID();
      const details = `Snack machine with id ${id} not found`;
      service.unloadMoney.mockReturnValueOnce(throwError(() => ({ code: status.NOT_FOUND, details })));

      const result = protoClient.unloadMoney(id, randomUUIDv7());

      await expect(result).rejects.toBeInstanceOf(EntityNotFoundException);
      await expect(result).rejects.toThrow(details);
    });

    it('should rethrow other errors unchanged', async () => {
      const error = { code: status.INTERNAL, details: 'Internal server error' };
      service.unloadMoney.mockReturnValueOnce(throwError(() => error));

      await expect(protoClient.unloadMoney(randomUUID(), randomUUIDv7())).rejects.toBe(error);
    });
  });

  describe('#createSnackMachine', () => {
    it('should call grpc client with correct data and a deadline 5 s from now', async () => {
      const id = randomUUID();

      await protoClient.createSnackMachine(id);

      expect(service.createSnackMachine.mock.calls).toStrictEqual([[{ id }, { deadline: now + deadlineMs }]]);
    });

    it('should give every call a deadline of its own', async () => {
      const id = randomUUID();

      await protoClient.createSnackMachine(id);
      vi.advanceTimersByTime(60_000);
      await protoClient.createSnackMachine(id);

      expect(service.createSnackMachine.mock.calls).toStrictEqual([
        [{ id }, { deadline: now + deadlineMs }],
        [{ id }, { deadline: now + 60_000 + deadlineMs }],
      ]);
    });

    it('should resolve once the snack machine is created', async () => {
      await expect(protoClient.createSnackMachine(randomUUID())).resolves.toBeUndefined();
    });

    it('should rethrow DEADLINE_EXCEEDED as GatewayTimeoutException', async () => {
      vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      service.createSnackMachine.mockReturnValueOnce(throwError(() => deadlineExceeded));

      await expect(protoClient.createSnackMachine(randomUUID())).rejects.toBeInstanceOf(GatewayTimeoutException);
    });

    it('should rethrow UNAVAILABLE as ServiceUnavailableException', async () => {
      vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      const error = { code: status.UNAVAILABLE, details: 'No connection established' };
      service.createSnackMachine.mockReturnValueOnce(throwError(() => error));

      await expect(protoClient.createSnackMachine(randomUUID())).rejects.toBeInstanceOf(ServiceUnavailableException);
    });

    it('should rethrow other errors unchanged', async () => {
      const error = { code: status.INTERNAL, details: 'Internal server error' };
      service.createSnackMachine.mockReturnValueOnce(throwError(() => error));

      await expect(protoClient.createSnackMachine(randomUUID())).rejects.toBe(error);
    });
  });

  describe('#deleteSnackMachine', () => {
    it('should call grpc client with correct data and a deadline 5 s from now', async () => {
      const id = randomUUID();

      await protoClient.deleteSnackMachine(id);

      expect(service.deleteSnackMachine.mock.calls).toStrictEqual([[{ id }, { deadline: now + deadlineMs }]]);
    });

    it('should give every call a deadline of its own', async () => {
      const id = randomUUID();

      await protoClient.deleteSnackMachine(id);
      vi.advanceTimersByTime(60_000);
      await protoClient.deleteSnackMachine(id);

      expect(service.deleteSnackMachine.mock.calls).toStrictEqual([
        [{ id }, { deadline: now + deadlineMs }],
        [{ id }, { deadline: now + 60_000 + deadlineMs }],
      ]);
    });

    it('should resolve once the snack machine is deleted', async () => {
      await expect(protoClient.deleteSnackMachine(randomUUID())).resolves.toBeUndefined();
    });

    it('should rethrow DEADLINE_EXCEEDED as GatewayTimeoutException', async () => {
      vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      service.deleteSnackMachine.mockReturnValueOnce(throwError(() => deadlineExceeded));

      await expect(protoClient.deleteSnackMachine(randomUUID())).rejects.toBeInstanceOf(GatewayTimeoutException);
    });

    it('should rethrow UNAVAILABLE as ServiceUnavailableException', async () => {
      vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      const error = { code: status.UNAVAILABLE, details: 'No connection established' };
      service.deleteSnackMachine.mockReturnValueOnce(throwError(() => error));

      await expect(protoClient.deleteSnackMachine(randomUUID())).rejects.toBeInstanceOf(ServiceUnavailableException);
    });

    it('should rethrow other errors unchanged', async () => {
      const error = { code: status.INTERNAL, details: 'Internal server error' };
      service.deleteSnackMachine.mockReturnValueOnce(throwError(() => error));

      await expect(protoClient.deleteSnackMachine(randomUUID())).rejects.toBe(error);
    });
  });
});
