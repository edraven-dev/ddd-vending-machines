import { status } from '@grpc/grpc-js';
import { GatewayTimeoutException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@vending-machines/config';
import { LoggerModule } from '@vending-machines/logger';
import type { SnackMachineProtoService } from '@vending-machines/proto';
import { Id, InvalidOperationException } from '@vending-machines/shared';
import { EntityNotFoundException } from '@vending-machines/shared/application';
import { of, throwError } from 'rxjs';
import {
  GrpcSnackMachineGateway,
  SNACK_MACHINE_PROTO_SERVICE,
} from '../../../infrastructure/grpc/grpc-snack-machine.gateway';

describe('GrpcSnackMachineGateway', () => {
  const deadlineMs = 5_000;
  const now = new Date('2026-12-10T12:00:00.000Z').getTime();
  const service = {
    unloadMoney: vi.fn<SnackMachineProtoService['unloadMoney']>(() => of({ money: [1, 2, 3, 4, 5, 6] })),
    createSnackMachine: vi.fn<SnackMachineProtoService['createSnackMachine']>(() => of(void 0)),
    deleteSnackMachine: vi.fn<SnackMachineProtoService['deleteSnackMachine']>(() => of(void 0)),
  };
  const deadlineExceeded = { code: status.DEADLINE_EXCEEDED, details: 'Deadline exceeded after 5.001s' };
  let gateway: GrpcSnackMachineGateway;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [LoggerModule],
      providers: [
        GrpcSnackMachineGateway,
        { provide: SNACK_MACHINE_PROTO_SERVICE, useValue: service },
        { provide: ConfigService, useValue: new ConfigService({ GRPC_DEADLINE_MS: deadlineMs }) },
      ],
    }).compile();

    gateway = module.get(GrpcSnackMachineGateway);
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
      const id = Id.generate();
      const operationId = Id.generate();

      await gateway.unloadMoney(id, operationId);

      expect(service.unloadMoney.mock.calls).toStrictEqual([
        [{ id: id.value, operationId: operationId.value }, { deadline: now + deadlineMs }],
      ]);
    });

    it('should give every call a deadline of its own', async () => {
      const id = Id.generate();
      const operationId = Id.generate();

      await gateway.unloadMoney(id, operationId);
      vi.advanceTimersByTime(60_000);
      await gateway.unloadMoney(id, operationId);

      expect(service.unloadMoney.mock.calls).toStrictEqual([
        [{ id: id.value, operationId: operationId.value }, { deadline: now + deadlineMs }],
        [{ id: id.value, operationId: operationId.value }, { deadline: now + 60_000 + deadlineMs }],
      ]);
    });

    it('should return the money that the snack machine answers', async () => {
      const money = await gateway.unloadMoney(Id.generate(), Id.generate());

      expect(money).toStrictEqual([1, 2, 3, 4, 5, 6]);
    });

    it('should rethrow DEADLINE_EXCEEDED as GatewayTimeoutException', async () => {
      const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      service.unloadMoney.mockReturnValueOnce(throwError(() => deadlineExceeded));

      await expect(gateway.unloadMoney(Id.generate(), Id.generate())).rejects.toBeInstanceOf(GatewayTimeoutException);

      expect(warn).toHaveBeenCalledWith('DEADLINE_EXCEEDED: Deadline exceeded after 5.001s', 'GrpcSnackMachineGateway');
    });

    it('should rethrow FAILED_PRECONDITION as InvalidOperationException', async () => {
      const details = 'Cannot unload money during transaction';
      service.unloadMoney.mockReturnValueOnce(throwError(() => ({ code: status.FAILED_PRECONDITION, details })));

      const result = gateway.unloadMoney(Id.generate(), Id.generate());

      await expect(result).rejects.toBeInstanceOf(InvalidOperationException);
      await expect(result).rejects.toThrow(details);
    });

    it('should rethrow NOT_FOUND as EntityNotFoundException', async () => {
      const id = Id.generate();
      const details = `Snack machine with id ${id.value} not found`;
      service.unloadMoney.mockReturnValueOnce(throwError(() => ({ code: status.NOT_FOUND, details })));

      const result = gateway.unloadMoney(id, Id.generate());

      await expect(result).rejects.toBeInstanceOf(EntityNotFoundException);
      await expect(result).rejects.toThrow(details);
    });

    it('should rethrow other errors unchanged', async () => {
      const error = { code: status.INTERNAL, details: 'Internal server error' };
      service.unloadMoney.mockReturnValueOnce(throwError(() => error));

      await expect(gateway.unloadMoney(Id.generate(), Id.generate())).rejects.toBe(error);
    });
  });

  describe('#create', () => {
    it('should call grpc client with correct data and a deadline 5 s from now', async () => {
      const id = Id.generate();

      await gateway.create(id, 2);

      expect(service.createSnackMachine.mock.calls).toStrictEqual([
        [{ id: id.value, number: 2 }, { deadline: now + deadlineMs }],
      ]);
    });

    it('should give every call a deadline of its own', async () => {
      const id = Id.generate();

      await gateway.create(id, 2);
      vi.advanceTimersByTime(60_000);
      await gateway.create(id, 2);

      expect(service.createSnackMachine.mock.calls).toStrictEqual([
        [{ id: id.value, number: 2 }, { deadline: now + deadlineMs }],
        [{ id: id.value, number: 2 }, { deadline: now + 60_000 + deadlineMs }],
      ]);
    });

    it('should resolve once the snack machine is created', async () => {
      await expect(gateway.create(Id.generate(), 1)).resolves.toBeUndefined();
    });

    it('should also resolve if an earlier call has created the snack machine', async () => {
      const error = { code: status.ALREADY_EXISTS, details: 'Snack machine with id 1 already exists' };
      service.createSnackMachine.mockReturnValueOnce(throwError(() => error));

      await expect(gateway.create(Id.generate(), 1)).resolves.toBeUndefined();
    });

    it('should rethrow DEADLINE_EXCEEDED as GatewayTimeoutException', async () => {
      vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      service.createSnackMachine.mockReturnValueOnce(throwError(() => deadlineExceeded));

      await expect(gateway.create(Id.generate(), 1)).rejects.toBeInstanceOf(GatewayTimeoutException);
    });

    it('should rethrow UNAVAILABLE as ServiceUnavailableException', async () => {
      vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      const error = { code: status.UNAVAILABLE, details: 'No connection established' };
      service.createSnackMachine.mockReturnValueOnce(throwError(() => error));

      await expect(gateway.create(Id.generate(), 1)).rejects.toBeInstanceOf(ServiceUnavailableException);
    });

    it('should rethrow other errors unchanged', async () => {
      const error = { code: status.INTERNAL, details: 'Internal server error' };
      service.createSnackMachine.mockReturnValueOnce(throwError(() => error));

      await expect(gateway.create(Id.generate(), 1)).rejects.toBe(error);
    });
  });

  describe('#delete', () => {
    it('should call grpc client with correct data and a deadline 5 s from now', async () => {
      const id = Id.generate();

      await gateway.delete(id);

      expect(service.deleteSnackMachine.mock.calls).toStrictEqual([[{ id: id.value }, { deadline: now + deadlineMs }]]);
    });

    it('should give every call a deadline of its own', async () => {
      const id = Id.generate();

      await gateway.delete(id);
      vi.advanceTimersByTime(60_000);
      await gateway.delete(id);

      expect(service.deleteSnackMachine.mock.calls).toStrictEqual([
        [{ id: id.value }, { deadline: now + deadlineMs }],
        [{ id: id.value }, { deadline: now + 60_000 + deadlineMs }],
      ]);
    });

    it('should resolve once the snack machine is deleted', async () => {
      await expect(gateway.delete(Id.generate())).resolves.toBeUndefined();
    });

    it('should rethrow DEADLINE_EXCEEDED as GatewayTimeoutException', async () => {
      vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      service.deleteSnackMachine.mockReturnValueOnce(throwError(() => deadlineExceeded));

      await expect(gateway.delete(Id.generate())).rejects.toBeInstanceOf(GatewayTimeoutException);
    });

    it('should rethrow UNAVAILABLE as ServiceUnavailableException', async () => {
      vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      const error = { code: status.UNAVAILABLE, details: 'No connection established' };
      service.deleteSnackMachine.mockReturnValueOnce(throwError(() => error));

      await expect(gateway.delete(Id.generate())).rejects.toBeInstanceOf(ServiceUnavailableException);
    });

    it('should rethrow other errors unchanged', async () => {
      const error = { code: status.INTERNAL, details: 'Internal server error' };
      service.deleteSnackMachine.mockReturnValueOnce(throwError(() => error));

      await expect(gateway.delete(Id.generate())).rejects.toBe(error);
    });
  });
});
