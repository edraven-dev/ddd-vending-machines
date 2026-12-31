import { GatewayTimeoutException, ServiceUnavailableException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Id } from '@vending-machines/shared';
import { UnitOfWork } from '@vending-machines/shared/application';
import { CreateHeadOfficeHandler } from '../../../application/commands/create-head-office.handler';
import { AtmGateway } from '../../../application/ports/atm.gateway';
import { SnackMachineGateway } from '../../../application/ports/snack-machine.gateway';
import { HeadOffice } from '../../../domain/head-office';
import { HeadOfficeFactory } from '../../../domain/head-office.factory';
import { HeadOfficeRepository } from '../../../domain/head-office.repository';

describe('CreateHeadOfficeHandler', () => {
  const atmId = Id.generate();
  const snackMachineId = Id.generate();
  const headOffice = new HeadOffice(Id.generate(), [atmId], [snackMachineId], new Date());
  let inTransaction = false;
  const transactional = async (callback: () => Promise<unknown>) => {
    inTransaction = true;
    try {
      return await callback();
    } finally {
      inTransaction = false;
    }
  };
  const calls: { call: string; inTransaction: boolean }[] = [];
  const record = (call: string) => calls.push({ call, inTransaction });
  const factory = { create: vi.fn<HeadOfficeFactory['create']>(() => headOffice) };
  const repository = {
    save: vi.fn<HeadOfficeRepository['save']>(() => {
      record('save');
    }),
  };
  const atmGateway = {
    create: vi.fn<AtmGateway['create']>(async () => {
      record('create atm');
      return atmId;
    }),
    delete: vi.fn<AtmGateway['delete']>(async () => {
      record('delete atm');
    }),
  };
  const snackMachineGateway = {
    create: vi.fn<SnackMachineGateway['create']>(async () => {
      record('create snack machine');
      return snackMachineId;
    }),
    delete: vi.fn<SnackMachineGateway['delete']>(async () => {
      record('delete snack machine');
    }),
  };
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

    handler = module.get(CreateHeadOfficeHandler);
  });

  afterEach(() => {
    calls.length = 0;
    vi.clearAllMocks();
  });

  describe('#execute', () => {
    it('should create both machines, then save the head office with their ids and return it', async () => {
      await expect(handler.execute()).resolves.toBe(headOffice);

      expect(factory.create.mock.calls).toStrictEqual([[atmId, snackMachineId]]);
      expect(repository.save.mock.calls).toStrictEqual([[headOffice]]);
      expect(calls).toEqual([
        { call: 'create atm', inTransaction: false },
        { call: 'create snack machine', inTransaction: false },
        { call: 'save', inTransaction: true },
      ]);
    });

    it('should do nothing else and rethrow if the ATM is not created', async () => {
      const error = new ServiceUnavailableException();
      atmGateway.create.mockRejectedValueOnce(error);

      await expect(handler.execute()).rejects.toBe(error);

      expect(calls).toEqual([]);
    });

    it('should delete the ATM again and rethrow if the snack machine is not created', async () => {
      const error = new GatewayTimeoutException();
      snackMachineGateway.create.mockRejectedValueOnce(error);

      await expect(handler.execute()).rejects.toBe(error);

      expect(calls.map(({ call }) => call)).toEqual(['create atm', 'delete atm']);
      expect(atmGateway.delete.mock.calls).toStrictEqual([[atmId]]);
    });

    it('should delete both machines again, outside of a transaction, and rethrow if the head office is not saved', async () => {
      const error = new Error('connection lost');
      repository.save.mockRejectedValueOnce(error);

      await expect(handler.execute()).rejects.toBe(error);

      expect(calls.slice(2)).toEqual([
        { call: 'delete atm', inTransaction: false },
        { call: 'delete snack machine', inTransaction: false },
      ]);
      expect(atmGateway.delete.mock.calls).toStrictEqual([[atmId]]);
      expect(snackMachineGateway.delete.mock.calls).toStrictEqual([[snackMachineId]]);
    });

    it.each([
      { step: 'the snack machine is not created', method: snackMachineGateway.create },
      { step: 'the head office is not saved', method: repository.save },
    ])('should rethrow why $step even if the ATM cannot be deleted', async ({ method }) => {
      const error = new Error('connection lost');
      method.mockRejectedValueOnce(error);
      atmGateway.delete.mockRejectedValueOnce(new ServiceUnavailableException());

      await expect(handler.execute()).rejects.toBe(error);
    });
  });
});
