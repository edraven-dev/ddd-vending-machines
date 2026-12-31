import { GatewayTimeoutException, ServiceUnavailableException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Id } from '@vending-machines/shared';
import { UnitOfWork } from '@vending-machines/shared/application';
import { CreateHeadOfficeCommand } from '../../../application/commands/create-head-office.command';
import { CreateHeadOfficeHandler } from '../../../application/commands/create-head-office.handler';
import { AtmGateway } from '../../../application/ports/atm.gateway';
import { SnackMachineGateway } from '../../../application/ports/snack-machine.gateway';
import { HeadOffice } from '../../../domain/head-office';
import { HeadOfficeFactory } from '../../../domain/head-office.factory';
import { HeadOfficeRepository } from '../../../domain/head-office.repository';

describe('CreateHeadOfficeHandler', () => {
  const id = Id.generate();
  const atmId = Id.generate();
  const snackMachineId = Id.generate();
  const command = new CreateHeadOfficeCommand(id);
  const now = new Date('2026-11-13T12:00:00.000Z');
  const expiresAt = new Date('2026-11-14T12:00:00.000Z');
  const savedExpiresAt: Date[] = [];
  let headOffice: HeadOffice;
  const factory = { create: vi.fn<HeadOfficeFactory['create']>(() => headOffice) };
  const repository = {
    save: vi.fn<HeadOfficeRepository['save']>((saved) => {
      savedExpiresAt.push(saved.expiresAt);
    }),
  };
  const atmGateway = { create: vi.fn<AtmGateway['create']>(async () => atmId) };
  const snackMachineGateway = { create: vi.fn<SnackMachineGateway['create']>(async () => snackMachineId) };
  let inTransaction = false;
  const transactional = vi.fn<(callback: () => Promise<unknown>) => Promise<unknown>>(async (callback) => {
    inTransaction = true;
    try {
      return await callback();
    } finally {
      inTransaction = false;
    }
  });
  let handler: CreateHeadOfficeHandler;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CreateHeadOfficeHandler,
        { provide: UnitOfWork, useValue: { run: transactional } },
        { provide: HeadOfficeFactory, useValue: factory },
        { provide: HeadOfficeRepository, useValue: repository },
        { provide: AtmGateway, useValue: atmGateway },
        { provide: SnackMachineGateway, useValue: snackMachineGateway },
      ],
    }).compile();

    handler = module.get<CreateHeadOfficeHandler>(CreateHeadOfficeHandler);
  });

  beforeEach(() => {
    vi.useFakeTimers({ now, toFake: ['Date'] });
    headOffice = new HeadOffice(id, [], [], expiresAt);
    savedExpiresAt.length = 0;
  });

  afterEach(() => {
    vi.resetAllMocks();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe('#execute', () => {
    it('should create the head office, create both machines, list them and return the head office', async () => {
      await expect(handler.execute(command)).resolves.toBe(headOffice);

      expect(factory.create.mock.calls).toStrictEqual([[id]]);
      expect(headOffice.atmIds).toStrictEqual([atmId]);
      expect(headOffice.snackMachineIds).toStrictEqual([snackMachineId]);
      expect(savedExpiresAt).toStrictEqual([expiresAt, expiresAt]);
    });

    it('should save the operation ids of both machines first and the machines at the end', async () => {
      const saved: object[] = [];
      repository.save.mockImplementation(
        ({ atmIds, snackMachineIds, pendingAtmOperationId, pendingSnackMachineOperationId }) => {
          saved.push({ atmIds, snackMachineIds, pendingAtmOperationId, pendingSnackMachineOperationId });
        },
      );

      await handler.execute(command);

      const [[atmOperationId]] = atmGateway.create.mock.calls;
      const [[snackMachineOperationId]] = snackMachineGateway.create.mock.calls;
      expect(saved).toStrictEqual([
        {
          atmIds: [],
          snackMachineIds: [],
          pendingAtmOperationId: atmOperationId,
          pendingSnackMachineOperationId: snackMachineOperationId,
        },
        {
          atmIds: [atmId],
          snackMachineIds: [snackMachineId],
          pendingAtmOperationId: null,
          pendingSnackMachineOperationId: null,
        },
      ]);
    });

    it('should create the machines only once the head office is saved', async () => {
      let finishSave: () => void = () => undefined;
      repository.save.mockReturnValueOnce(
        new Promise<void>((resolve) => {
          finishSave = resolve;
        }),
      );

      const execution = handler.execute(command);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(atmGateway.create).not.toHaveBeenCalled();
      expect(snackMachineGateway.create).not.toHaveBeenCalled();
      finishSave();
      await execution;
      expect(atmGateway.create).toHaveBeenCalledOnce();
      expect(snackMachineGateway.create).toHaveBeenCalledOnce();
    });

    it('should create no machine and rethrow if saving the head office fails', async () => {
      const error = new Error('connection lost');
      repository.save.mockRejectedValueOnce(error);

      await expect(handler.execute(command)).rejects.toBe(error);
      expect(repository.save).toHaveBeenCalledOnce();
      expect(atmGateway.create).not.toHaveBeenCalled();
      expect(snackMachineGateway.create).not.toHaveBeenCalled();
    });

    it('should still create the snack machine, then expire the head office, save it again and rethrow if the ATM create fails', async () => {
      const error = new ServiceUnavailableException();
      atmGateway.create.mockRejectedValueOnce(error);

      await expect(handler.execute(command)).rejects.toBe(error);
      expect(snackMachineGateway.create).toHaveBeenCalledOnce();
      expect(repository.save.mock.calls).toStrictEqual([[headOffice], [headOffice]]);
      expect(savedExpiresAt).toStrictEqual([expiresAt, now]);
    });

    it('should still create the ATM, then expire the head office, save it again and rethrow if the snack machine create fails', async () => {
      const error = new GatewayTimeoutException();
      snackMachineGateway.create.mockRejectedValueOnce(error);

      await expect(handler.execute(command)).rejects.toBe(error);
      expect(atmGateway.create).toHaveBeenCalledOnce();
      expect(repository.save.mock.calls).toStrictEqual([[headOffice], [headOffice]]);
      expect(savedExpiresAt).toStrictEqual([expiresAt, now]);
    });

    it('should rethrow the ATM failure if both machine creates fail', async () => {
      const atmError = new ServiceUnavailableException();
      atmGateway.create.mockRejectedValueOnce(atmError);
      snackMachineGateway.create.mockRejectedValueOnce(new GatewayTimeoutException());

      await expect(handler.execute(command)).rejects.toBe(atmError);
      expect(repository.save).toHaveBeenCalledTimes(2);
    });

    it('should wait for both machine creates to settle before expiring the head office', async () => {
      const error = new ServiceUnavailableException();
      atmGateway.create.mockRejectedValueOnce(error);
      let finishSnackMachineCreate: () => void = () => undefined;
      snackMachineGateway.create.mockReturnValueOnce(
        new Promise<Id>((resolve) => {
          finishSnackMachineCreate = () => resolve(snackMachineId);
        }),
      );

      const execution = handler.execute(command).catch((reason: unknown) => reason);
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(savedExpiresAt).toStrictEqual([expiresAt]);
      finishSnackMachineCreate();
      await expect(execution).resolves.toBe(error);
      expect(savedExpiresAt).toHaveLength(2);
    });

    it('should expire the head office and rethrow if its machines cannot be listed', async () => {
      const error = new Error('connection lost');
      repository.save.mockResolvedValueOnce(undefined).mockRejectedValueOnce(error);

      await expect(handler.execute(command)).rejects.toBe(error);
      expect(savedExpiresAt).toStrictEqual([now]);
    });

    it('should save the head office in a transaction each time and create the machines outside of them', async () => {
      const calls: { call: string; inTransaction: boolean }[] = [];
      repository.save.mockImplementation(async () => {
        calls.push({ call: 'save', inTransaction });
      });
      atmGateway.create.mockImplementationOnce(async () => {
        calls.push({ call: 'createAtm', inTransaction });
        throw new ServiceUnavailableException();
      });
      snackMachineGateway.create.mockImplementationOnce(async () => {
        calls.push({ call: 'createSnackMachine', inTransaction });
        return snackMachineId;
      });

      await expect(handler.execute(command)).rejects.toThrow(ServiceUnavailableException);

      expect(transactional).toHaveBeenCalledTimes(2);
      expect(calls).toEqual([
        { call: 'save', inTransaction: true },
        { call: 'createAtm', inTransaction: false },
        { call: 'createSnackMachine', inTransaction: false },
        { call: 'save', inTransaction: true },
      ]);
    });
  });
});
