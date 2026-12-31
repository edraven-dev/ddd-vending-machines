import { status } from '@grpc/grpc-js';
import { GatewayTimeoutException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@vending-machines/config';
import { LoggerModule } from '@vending-machines/logger';
import type { AtmProtoService } from '@vending-machines/proto';
import { Id, InvalidOperationException, Money } from '@vending-machines/shared';
import { EntityNotFoundException } from '@vending-machines/shared/application';
import { of, throwError } from 'rxjs';
import { ATM_PROTO_SERVICE, GrpcAtmGateway } from '../../../infrastructure/grpc/grpc-atm.gateway';

describe('GrpcAtmGateway', () => {
  const deadlineMs = 5_000;
  const now = new Date('2026-12-10T12:00:00.000Z').getTime();
  const service = {
    loadMoney: vi.fn<AtmProtoService['loadMoney']>(() => of(void 0)),
    createAtm: vi.fn<AtmProtoService['createAtm']>(() => of(void 0)),
    deleteAtm: vi.fn<AtmProtoService['deleteAtm']>(() => of(void 0)),
  };
  const deadlineExceeded = { code: status.DEADLINE_EXCEEDED, details: 'Deadline exceeded after 5.001s' };
  let gateway: GrpcAtmGateway;

  const loadMoney = (id = Id.generate()): Promise<void> =>
    gateway.loadMoney(id, new Money(1, 1, 1, 1, 1, 1), Id.generate());

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [LoggerModule],
      providers: [
        GrpcAtmGateway,
        { provide: ATM_PROTO_SERVICE, useValue: service },
        { provide: ConfigService, useValue: new ConfigService({ GRPC_DEADLINE_MS: deadlineMs }) },
      ],
    }).compile();

    gateway = module.get(GrpcAtmGateway);
  });

  beforeEach(() => {
    vi.useFakeTimers({ now });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  describe('#loadMoney', () => {
    it('should send the atm id, the money and the operation id, with a deadline 5 s from now', async () => {
      const id = Id.generate();
      const operationId = Id.generate();

      await gateway.loadMoney(id, new Money(1, 2, 3, 4, 5, 6), operationId);

      expect(service.loadMoney.mock.calls).toStrictEqual([
        [{ id: id.value, money: [1, 2, 3, 4, 5, 6], operationId: operationId.value }, { deadline: now + deadlineMs }],
      ]);
    });

    it('should give every call a deadline of its own', async () => {
      await loadMoney();
      vi.advanceTimersByTime(60_000);
      await loadMoney();

      expect(service.loadMoney.mock.calls.map(([, options]) => options)).toStrictEqual([
        { deadline: now + deadlineMs },
        { deadline: now + 60_000 + deadlineMs },
      ]);
    });

    it('should rethrow DEADLINE_EXCEEDED as GatewayTimeoutException', async () => {
      const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      service.loadMoney.mockReturnValueOnce(throwError(() => deadlineExceeded));

      await expect(loadMoney()).rejects.toBeInstanceOf(GatewayTimeoutException);

      expect(warn).toHaveBeenCalledWith('DEADLINE_EXCEEDED: Deadline exceeded after 5.001s', 'GrpcAtmGateway');
    });

    it('should rethrow FAILED_PRECONDITION as InvalidOperationException', async () => {
      const details = 'Money components cannot be negative';
      service.loadMoney.mockReturnValueOnce(throwError(() => ({ code: status.FAILED_PRECONDITION, details })));

      const result = loadMoney();

      await expect(result).rejects.toBeInstanceOf(InvalidOperationException);
      await expect(result).rejects.toThrow(details);
    });

    it('should rethrow NOT_FOUND as EntityNotFoundException', async () => {
      const id = Id.generate();
      const details = `Atm with id ${id.value} not found`;
      service.loadMoney.mockReturnValueOnce(throwError(() => ({ code: status.NOT_FOUND, details })));

      const result = loadMoney(id);

      await expect(result).rejects.toBeInstanceOf(EntityNotFoundException);
      await expect(result).rejects.toThrow(details);
    });

    it('should rethrow other errors unchanged', async () => {
      const error = { code: status.INTERNAL, details: 'Internal server error' };
      service.loadMoney.mockReturnValueOnce(throwError(() => error));

      await expect(loadMoney()).rejects.toBe(error);
    });
  });

  describe('#create', () => {
    it('should call grpc client with correct data and a deadline 5 s from now', async () => {
      const id = Id.generate();

      await gateway.create(id, 2);

      expect(service.createAtm.mock.calls).toStrictEqual([
        [{ id: id.value, number: 2 }, { deadline: now + deadlineMs }],
      ]);
    });

    it('should give every call a deadline of its own', async () => {
      const id = Id.generate();

      await gateway.create(id, 2);
      vi.advanceTimersByTime(60_000);
      await gateway.create(id, 2);

      expect(service.createAtm.mock.calls).toStrictEqual([
        [{ id: id.value, number: 2 }, { deadline: now + deadlineMs }],
        [{ id: id.value, number: 2 }, { deadline: now + 60_000 + deadlineMs }],
      ]);
    });

    it('should resolve once the atm is created', async () => {
      await expect(gateway.create(Id.generate(), 1)).resolves.toBeUndefined();
    });

    it('should also resolve if an earlier call has created the atm', async () => {
      const error = { code: status.ALREADY_EXISTS, details: 'Atm with id 1 already exists' };
      service.createAtm.mockReturnValueOnce(throwError(() => error));

      await expect(gateway.create(Id.generate(), 1)).resolves.toBeUndefined();
    });

    it('should rethrow DEADLINE_EXCEEDED as GatewayTimeoutException', async () => {
      vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      service.createAtm.mockReturnValueOnce(throwError(() => deadlineExceeded));

      await expect(gateway.create(Id.generate(), 1)).rejects.toBeInstanceOf(GatewayTimeoutException);
    });

    it('should rethrow UNAVAILABLE as ServiceUnavailableException', async () => {
      vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      const error = { code: status.UNAVAILABLE, details: 'No connection established' };
      service.createAtm.mockReturnValueOnce(throwError(() => error));

      await expect(gateway.create(Id.generate(), 1)).rejects.toBeInstanceOf(ServiceUnavailableException);
    });

    it('should rethrow other errors unchanged', async () => {
      const error = { code: status.INTERNAL, details: 'Internal server error' };
      service.createAtm.mockReturnValueOnce(throwError(() => error));

      await expect(gateway.create(Id.generate(), 1)).rejects.toBe(error);
    });
  });

  describe('#delete', () => {
    it('should call grpc client with correct data and a deadline 5 s from now', async () => {
      const id = Id.generate();

      await gateway.delete(id);

      expect(service.deleteAtm.mock.calls).toStrictEqual([[{ id: id.value }, { deadline: now + deadlineMs }]]);
    });

    it('should give every call a deadline of its own', async () => {
      const id = Id.generate();

      await gateway.delete(id);
      vi.advanceTimersByTime(60_000);
      await gateway.delete(id);

      expect(service.deleteAtm.mock.calls).toStrictEqual([
        [{ id: id.value }, { deadline: now + deadlineMs }],
        [{ id: id.value }, { deadline: now + 60_000 + deadlineMs }],
      ]);
    });

    it('should resolve once the atm is deleted', async () => {
      await expect(gateway.delete(Id.generate())).resolves.toBeUndefined();
    });

    it('should rethrow DEADLINE_EXCEEDED as GatewayTimeoutException', async () => {
      vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      service.deleteAtm.mockReturnValueOnce(throwError(() => deadlineExceeded));

      await expect(gateway.delete(Id.generate())).rejects.toBeInstanceOf(GatewayTimeoutException);
    });

    it('should rethrow UNAVAILABLE as ServiceUnavailableException', async () => {
      vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      const error = { code: status.UNAVAILABLE, details: 'No connection established' };
      service.deleteAtm.mockReturnValueOnce(throwError(() => error));

      await expect(gateway.delete(Id.generate())).rejects.toBeInstanceOf(ServiceUnavailableException);
    });

    it('should rethrow other errors unchanged', async () => {
      const error = { code: status.INTERNAL, details: 'Internal server error' };
      service.deleteAtm.mockReturnValueOnce(throwError(() => error));

      await expect(gateway.delete(Id.generate())).rejects.toBe(error);
    });
  });
});
