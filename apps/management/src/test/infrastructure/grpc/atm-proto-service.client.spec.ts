import { status } from '@grpc/grpc-js';
import { GatewayTimeoutException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@vending-machines/config';
import { LoggerModule } from '@vending-machines/logger';
import type { AtmProtoService, LoadMoneyRequest } from '@vending-machines/proto';
import { CoinsAndNotes, InvalidOperationException } from '@vending-machines/shared';
import { EntityNotFoundException } from '@vending-machines/shared/application';
import { randomUUID, randomUUIDv7 } from 'crypto';
import { of, throwError } from 'rxjs';
import { ATM_PROTO_SERVICE, AtmProtoServiceClient } from '../../../infrastructure/grpc/atm-proto-service.client';

describe('AtmProtoServiceClient', () => {
  const deadlineMs = 5_000;
  const now = new Date('2026-12-10T12:00:00.000Z').getTime();
  const service = {
    loadMoney: vi.fn<AtmProtoService['loadMoney']>(() => of(void 0)),
    createAtm: vi.fn<AtmProtoService['createAtm']>(() => of(void 0)),
    deleteAtm: vi.fn<AtmProtoService['deleteAtm']>(() => of(void 0)),
  };
  const deadlineExceeded = { code: status.DEADLINE_EXCEEDED, details: 'Deadline exceeded after 5.001s' };
  let protoClient: AtmProtoServiceClient;

  const aLoadMoneyRequest = (id = randomUUID()): LoadMoneyRequest => ({
    id,
    money: [1, 1, 1, 1, 1, 1],
    operationId: randomUUIDv7(),
  });

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [LoggerModule],
      providers: [
        AtmProtoServiceClient,
        { provide: ATM_PROTO_SERVICE, useValue: service },
        { provide: ConfigService, useValue: new ConfigService({ GRPC_DEADLINE_MS: deadlineMs }) },
      ],
    }).compile();

    protoClient = module.get<AtmProtoServiceClient>(AtmProtoServiceClient);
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
      const id = randomUUID();
      const money: CoinsAndNotes = [1, 2, 3, 4, 5, 6];
      const operationId = randomUUIDv7();

      await protoClient.loadMoney({ id, money, operationId });

      expect(service.loadMoney.mock.calls).toStrictEqual([
        [{ id, money: [1, 2, 3, 4, 5, 6], operationId }, { deadline: now + deadlineMs }],
      ]);
    });

    it('should give every call a deadline of its own', async () => {
      const dto = aLoadMoneyRequest();

      await protoClient.loadMoney(dto);
      vi.advanceTimersByTime(60_000);
      await protoClient.loadMoney(dto);

      expect(service.loadMoney.mock.calls).toStrictEqual([
        [dto, { deadline: now + deadlineMs }],
        [dto, { deadline: now + 60_000 + deadlineMs }],
      ]);
    });

    it('should rethrow DEADLINE_EXCEEDED as GatewayTimeoutException', async () => {
      const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      service.loadMoney.mockReturnValueOnce(throwError(() => deadlineExceeded));

      await expect(protoClient.loadMoney(aLoadMoneyRequest())).rejects.toBeInstanceOf(GatewayTimeoutException);

      expect(warn).toHaveBeenCalledWith('DEADLINE_EXCEEDED: Deadline exceeded after 5.001s', 'AtmProtoServiceClient');
    });

    it('should rethrow FAILED_PRECONDITION as InvalidOperationException', async () => {
      const details = 'Money components cannot be negative';
      service.loadMoney.mockReturnValueOnce(throwError(() => ({ code: status.FAILED_PRECONDITION, details })));

      const result = protoClient.loadMoney(aLoadMoneyRequest());

      await expect(result).rejects.toBeInstanceOf(InvalidOperationException);
      await expect(result).rejects.toThrow(details);
    });

    it('should rethrow NOT_FOUND as EntityNotFoundException', async () => {
      const id = randomUUID();
      const details = `Atm with id ${id} not found`;
      service.loadMoney.mockReturnValueOnce(throwError(() => ({ code: status.NOT_FOUND, details })));

      const result = protoClient.loadMoney(aLoadMoneyRequest(id));

      await expect(result).rejects.toBeInstanceOf(EntityNotFoundException);
      await expect(result).rejects.toThrow(details);
    });

    it('should rethrow other errors unchanged', async () => {
      const error = { code: status.INTERNAL, details: 'Internal server error' };
      service.loadMoney.mockReturnValueOnce(throwError(() => error));

      await expect(protoClient.loadMoney(aLoadMoneyRequest())).rejects.toBe(error);
    });
  });

  describe('#createAtm', () => {
    it('should call grpc client with correct data and a deadline 5 s from now', async () => {
      const id = randomUUID();

      await protoClient.createAtm(id);

      expect(service.createAtm.mock.calls).toStrictEqual([[{ id }, { deadline: now + deadlineMs }]]);
    });

    it('should give every call a deadline of its own', async () => {
      const id = randomUUID();

      await protoClient.createAtm(id);
      vi.advanceTimersByTime(60_000);
      await protoClient.createAtm(id);

      expect(service.createAtm.mock.calls).toStrictEqual([
        [{ id }, { deadline: now + deadlineMs }],
        [{ id }, { deadline: now + 60_000 + deadlineMs }],
      ]);
    });

    it('should resolve once the atm is created', async () => {
      await expect(protoClient.createAtm(randomUUID())).resolves.toBeUndefined();
    });

    it('should rethrow DEADLINE_EXCEEDED as GatewayTimeoutException', async () => {
      vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      service.createAtm.mockReturnValueOnce(throwError(() => deadlineExceeded));

      await expect(protoClient.createAtm(randomUUID())).rejects.toBeInstanceOf(GatewayTimeoutException);
    });

    it('should rethrow UNAVAILABLE as ServiceUnavailableException', async () => {
      vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      const error = { code: status.UNAVAILABLE, details: 'No connection established' };
      service.createAtm.mockReturnValueOnce(throwError(() => error));

      await expect(protoClient.createAtm(randomUUID())).rejects.toBeInstanceOf(ServiceUnavailableException);
    });

    it('should rethrow other errors unchanged', async () => {
      const error = { code: status.INTERNAL, details: 'Internal server error' };
      service.createAtm.mockReturnValueOnce(throwError(() => error));

      await expect(protoClient.createAtm(randomUUID())).rejects.toBe(error);
    });
  });

  describe('#deleteAtm', () => {
    it('should call grpc client with correct data and a deadline 5 s from now', async () => {
      const id = randomUUID();

      await protoClient.deleteAtm(id);

      expect(service.deleteAtm.mock.calls).toStrictEqual([[{ id }, { deadline: now + deadlineMs }]]);
    });

    it('should give every call a deadline of its own', async () => {
      const id = randomUUID();

      await protoClient.deleteAtm(id);
      vi.advanceTimersByTime(60_000);
      await protoClient.deleteAtm(id);

      expect(service.deleteAtm.mock.calls).toStrictEqual([
        [{ id }, { deadline: now + deadlineMs }],
        [{ id }, { deadline: now + 60_000 + deadlineMs }],
      ]);
    });

    it('should resolve once the atm is deleted', async () => {
      await expect(protoClient.deleteAtm(randomUUID())).resolves.toBeUndefined();
    });

    it('should rethrow DEADLINE_EXCEEDED as GatewayTimeoutException', async () => {
      vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      service.deleteAtm.mockReturnValueOnce(throwError(() => deadlineExceeded));

      await expect(protoClient.deleteAtm(randomUUID())).rejects.toBeInstanceOf(GatewayTimeoutException);
    });

    it('should rethrow UNAVAILABLE as ServiceUnavailableException', async () => {
      vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      const error = { code: status.UNAVAILABLE, details: 'No connection established' };
      service.deleteAtm.mockReturnValueOnce(throwError(() => error));

      await expect(protoClient.deleteAtm(randomUUID())).rejects.toBeInstanceOf(ServiceUnavailableException);
    });

    it('should rethrow other errors unchanged', async () => {
      const error = { code: status.INTERNAL, details: 'Internal server error' };
      service.deleteAtm.mockReturnValueOnce(throwError(() => error));

      await expect(protoClient.deleteAtm(randomUUID())).rejects.toBe(error);
    });
  });
});
