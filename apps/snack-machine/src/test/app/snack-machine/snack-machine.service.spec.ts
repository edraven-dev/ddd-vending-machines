import { MikroORM } from '@mikro-orm/core';
import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Id, InvalidOperationException, Money } from '@vending-machines/shared';
import { MoneyUnloads } from '../../../app/snack-machine/money-unloads.interface';
import type { SnackMachine } from '../../../app/snack-machine/snack-machine';
import { SnackMachineRepository } from '../../../app/snack-machine/snack-machine.repository.interface';
import { SnackMachineService } from '../../../app/snack-machine/snack-machine.service';

describe('SnackMachineService', () => {
  const operationId = Id.generate();
  const recordedMoney = new Money(1, 2, 3, 4, 5, 6);
  const snackMachine = {
    id: Id.generate(),
    moneyInside: Money.TwentyDollar,
    unloadMoney: vi.fn<SnackMachine['unloadMoney']>(() => Money.TwentyDollar),
  };
  const repositoryMock = {
    findOne: vi.fn<() => Promise<typeof snackMachine | null>>(async () => snackMachine),
    save: vi.fn<SnackMachineRepository['save']>(),
  };
  const moneyUnloadsMock = {
    find: vi.fn<MoneyUnloads['find']>(async () => null),
    record: vi.fn<MoneyUnloads['record']>(async () => undefined),
  };
  let inTransaction = false;
  const transactional = vi.fn<(callback: () => Promise<unknown>) => Promise<unknown>>(async (callback) => {
    inTransaction = true;
    try {
      return await callback();
    } finally {
      inTransaction = false;
    }
  });
  let service: SnackMachineService;

  beforeAll(async () => {
    const orm = Object.setPrototypeOf({ em: { name: 'default', fork: () => ({}), transactional } }, MikroORM.prototype);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SnackMachineService,
        { provide: MikroORM, useValue: orm },
        { provide: SnackMachineRepository, useValue: repositoryMock },
        { provide: MoneyUnloads, useValue: moneyUnloadsMock },
      ],
    }).compile();

    service = module.get<SnackMachineService>(SnackMachineService);
  });

  afterEach(() => {
    vi.resetAllMocks();
    vi.restoreAllMocks();
  });

  describe('#unloadMoney', () => {
    it('should look for the receipt of the operation before it locks the snack machine', async () => {
      await service.unloadMoney(snackMachine.id, operationId);

      expect(moneyUnloadsMock.find.mock.calls[0]).toStrictEqual([operationId]);
      expect(moneyUnloadsMock.find.mock.invocationCallOrder[0]).toBeLessThan(
        repositoryMock.findOne.mock.invocationCallOrder[0],
      );
    });

    it('should call repository.findOne with correct id and lock the snack machine', async () => {
      await service.unloadMoney(snackMachine.id, operationId);

      expect(repositoryMock.findOne).toHaveBeenCalledWith(snackMachine.id, { lock: true });
    });

    it('should look for the receipt of the operation again once it holds the lock of the snack machine', async () => {
      await service.unloadMoney(snackMachine.id, operationId);

      expect(moneyUnloadsMock.find.mock.calls).toStrictEqual([[operationId], [operationId]]);
      expect(repositoryMock.findOne.mock.invocationCallOrder[0]).toBeLessThan(
        moneyUnloadsMock.find.mock.invocationCallOrder[1],
      );
    });

    it('should return the recorded money without locking the snack machine when the operation was applied before', async () => {
      moneyUnloadsMock.find.mockResolvedValueOnce(recordedMoney);

      await expect(service.unloadMoney(snackMachine.id, operationId)).resolves.toEqual({ money: [1, 2, 3, 4, 5, 6] });

      expect(moneyUnloadsMock.find).toHaveBeenCalledOnce();
      expect(repositoryMock.findOne).not.toHaveBeenCalled();
      expect(snackMachine.unloadMoney).not.toHaveBeenCalled();
      expect(moneyUnloadsMock.record).not.toHaveBeenCalled();
      expect(repositoryMock.save).not.toHaveBeenCalled();
    });

    it('should return the money recorded while it waited for the lock without unloading the snack machine again', async () => {
      moneyUnloadsMock.find.mockResolvedValueOnce(null).mockResolvedValueOnce(recordedMoney);

      await expect(service.unloadMoney(snackMachine.id, operationId)).resolves.toEqual({ money: [1, 2, 3, 4, 5, 6] });

      expect(repositoryMock.findOne).toHaveBeenCalledOnce();
      expect(snackMachine.unloadMoney).not.toHaveBeenCalled();
      expect(moneyUnloadsMock.record).not.toHaveBeenCalled();
      expect(repositoryMock.save).not.toHaveBeenCalled();
    });

    it('should return the money recorded while it waited for the lock even when the snack machine was deleted meanwhile', async () => {
      repositoryMock.findOne.mockResolvedValueOnce(null);
      moneyUnloadsMock.find.mockResolvedValueOnce(null).mockResolvedValueOnce(recordedMoney);

      await expect(service.unloadMoney(snackMachine.id, operationId)).resolves.toEqual({ money: [1, 2, 3, 4, 5, 6] });

      expect(moneyUnloadsMock.record).not.toHaveBeenCalled();
      expect(repositoryMock.save).not.toHaveBeenCalled();
    });

    it('should throw NotFoundException and record nothing when the snack machine does not exist', async () => {
      repositoryMock.findOne.mockResolvedValueOnce(null);

      await expect(service.unloadMoney(snackMachine.id, operationId)).rejects.toThrow(
        new NotFoundException(`Snack machine with id ${snackMachine.id.value} not found`),
      );

      expect(moneyUnloadsMock.find).toHaveBeenCalledTimes(2);
      expect(moneyUnloadsMock.record).not.toHaveBeenCalled();
      expect(repositoryMock.save).not.toHaveBeenCalled();
    });

    it('should record nothing when the snack machine refuses to unload its money', async () => {
      snackMachine.unloadMoney.mockImplementationOnce(() => {
        throw new InvalidOperationException('Cannot unload money during transaction');
      });

      const unloading = service.unloadMoney(snackMachine.id, operationId);

      await expect(unloading).rejects.toBeInstanceOf(InvalidOperationException);
      await expect(unloading).rejects.toThrow('Cannot unload money during transaction');
      expect(moneyUnloadsMock.record).not.toHaveBeenCalled();
      expect(repositoryMock.save).not.toHaveBeenCalled();
    });

    it('should call snackMachine.unloadMoney', async () => {
      await service.unloadMoney(snackMachine.id, operationId);

      expect(snackMachine.unloadMoney).toHaveBeenCalledOnce();
    });

    it('should record the unloaded money for the snack machine under the operation id', async () => {
      await service.unloadMoney(snackMachine.id, operationId);

      expect(moneyUnloadsMock.record.mock.calls).toStrictEqual([[operationId, snackMachine.id, Money.TwentyDollar]]);
    });

    it('should call repository.save with proper data', async () => {
      await service.unloadMoney(snackMachine.id, operationId);

      expect(repositoryMock.save).toHaveBeenCalledWith(snackMachine);
    });

    it('should record the unloaded money and save the snack machine after unloading it, so that its event is staged', async () => {
      await service.unloadMoney(snackMachine.id, operationId);

      expect(snackMachine.unloadMoney.mock.invocationCallOrder[0]).toBeLessThan(
        moneyUnloadsMock.record.mock.invocationCallOrder[0],
      );
      expect(moneyUnloadsMock.record.mock.invocationCallOrder[0]).toBeLessThan(
        repositoryMock.save.mock.invocationCallOrder[0],
      );
    });

    it('should return the unloaded money', async () => {
      await expect(service.unloadMoney(snackMachine.id, operationId)).resolves.toEqual({ money: [0, 0, 0, 0, 0, 1] });
    });

    it('should look for the receipt, lock the snack machine, look again, record and save in this order in one transaction', async () => {
      const calls: [string, boolean][] = [];
      moneyUnloadsMock.find
        .mockImplementationOnce(async () => {
          calls.push(['find', inTransaction]);
          return null;
        })
        .mockImplementationOnce(async () => {
          calls.push(['find', inTransaction]);
          return null;
        });
      repositoryMock.findOne.mockImplementationOnce(async () => {
        calls.push(['findOne', inTransaction]);
        return snackMachine;
      });
      moneyUnloadsMock.record.mockImplementationOnce(async () => {
        calls.push(['record', inTransaction]);
      });
      repositoryMock.save.mockImplementationOnce(async () => {
        calls.push(['save', inTransaction]);
      });

      await expect(service.unloadMoney(snackMachine.id, operationId)).resolves.toEqual({ money: [0, 0, 0, 0, 0, 1] });

      expect(transactional).toHaveBeenCalledOnce();
      expect(calls).toEqual([
        ['find', true],
        ['findOne', true],
        ['find', true],
        ['record', true],
        ['save', true],
      ]);
    });
  });
});
