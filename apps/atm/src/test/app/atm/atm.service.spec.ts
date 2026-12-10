import { MikroORM } from '@mikro-orm/core';
import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Id, Money } from '@vending-machines/shared';
import type { Atm } from '../../../app/atm/atm';
import { AtmRepository } from '../../../app/atm/atm.repository.interface';
import { AtmService } from '../../../app/atm/atm.service';
import { MoneyLoads } from '../../../app/atm/money-loads.interface';

describe('AtmService', () => {
  const atm = { id: Id.generate(), loadMoney: vi.fn<Atm['loadMoney']>() };
  const operationId = Id.generate();
  const money = new Money(1, 1, 1, 1, 1, 1);
  const repository = {
    findOne: vi.fn<(id: Id, options?: { lock?: boolean }) => Promise<typeof atm | null>>(async () => atm),
    save: vi.fn<AtmRepository['save']>(),
  };
  const moneyLoads = {
    exists: vi.fn<MoneyLoads['exists']>(async () => false),
    tryRecord: vi.fn<MoneyLoads['tryRecord']>(async () => true),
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
  let service: AtmService;

  beforeAll(async () => {
    const orm = Object.setPrototypeOf({ em: { name: 'default', fork: () => ({}), transactional } }, MikroORM.prototype);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AtmService,
        { provide: MikroORM, useValue: orm },
        { provide: AtmRepository, useValue: repository },
        { provide: MoneyLoads, useValue: moneyLoads },
      ],
    }).compile();

    service = module.get<AtmService>(AtmService);
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  describe('#loadMoney', () => {
    it('should lock the atm with the correct id while reading it', async () => {
      await service.loadMoney(atm.id, money, operationId);

      expect(repository.findOne).toHaveBeenCalledExactlyOnceWith(atm.id, { lock: true });
    });

    it('should throw error if atm not found', async () => {
      repository.findOne.mockResolvedValueOnce(null);

      await expect(service.loadMoney(atm.id, money, operationId)).rejects.toThrow(NotFoundException);
    });

    it('should call atm.loadMoney with correct money', async () => {
      await service.loadMoney(atm.id, money, operationId);

      expect(atm.loadMoney).toHaveBeenCalledWith(money);
    });

    it('should call repository.save with correct atm', async () => {
      await service.loadMoney(atm.id, money, operationId);

      expect(repository.save).toHaveBeenCalledWith(atm);
    });

    it('should save the atm after loading the money, so that its event is saved with it', async () => {
      await service.loadMoney(atm.id, money, operationId);

      expect(atm.loadMoney.mock.invocationCallOrder[0]).toBeLessThan(repository.save.mock.invocationCallOrder[0]);
    });

    it('should look for the receipt, lock the atm, record the operation and save the atm in one transaction', async () => {
      const steps: string[] = [];
      const step = (name: string) => steps.push(`${name} ${inTransaction ? 'inside' : 'outside'} the transaction`);
      moneyLoads.exists.mockImplementationOnce(async () => {
        step('exists');
        return false;
      });
      repository.findOne.mockImplementationOnce(async () => {
        step('findOne');
        return atm;
      });
      moneyLoads.tryRecord.mockImplementationOnce(async () => {
        step('tryRecord');
        return true;
      });
      repository.save.mockImplementationOnce(async () => {
        step('save');
      });

      await service.loadMoney(atm.id, money, operationId);

      expect(steps).toEqual([
        'exists inside the transaction',
        'findOne inside the transaction',
        'tryRecord inside the transaction',
        'save inside the transaction',
      ]);
      expect(transactional).toHaveBeenCalledOnce();
    });

    it('should fail when the transaction fails', async () => {
      repository.save.mockRejectedValueOnce(new Error('connection lost'));

      await expect(service.loadMoney(atm.id, money, operationId)).rejects.toThrow('connection lost');
    });

    it('should look for a receipt of the operation by its id', async () => {
      await service.loadMoney(atm.id, money, operationId);

      expect(moneyLoads.exists).toHaveBeenCalledExactlyOnceWith(operationId);
    });

    it('should record the operation for the atm', async () => {
      await service.loadMoney(atm.id, money, operationId);

      expect(moneyLoads.tryRecord).toHaveBeenCalledExactlyOnceWith(operationId, atm.id);
    });

    it('should look for a receipt, lock the atm, record the operation, then load the money and save the atm', async () => {
      await service.loadMoney(atm.id, money, operationId);

      const [lookedUp] = moneyLoads.exists.mock.invocationCallOrder;
      const [locked] = repository.findOne.mock.invocationCallOrder;
      const [recorded] = moneyLoads.tryRecord.mock.invocationCallOrder;
      const [loaded] = atm.loadMoney.mock.invocationCallOrder;
      const [saved] = repository.save.mock.invocationCallOrder;
      expect(lookedUp).toBeLessThan(locked);
      expect(locked).toBeLessThan(recorded);
      expect(recorded).toBeLessThan(loaded);
      expect(loaded).toBeLessThan(saved);
    });

    it('should answer at once, without locking, loading or saving, when the operation has a receipt', async () => {
      moneyLoads.exists.mockResolvedValueOnce(true);

      await expect(service.loadMoney(atm.id, money, operationId)).resolves.toBeUndefined();

      expect(repository.findOne).not.toHaveBeenCalled();
      expect(moneyLoads.tryRecord).not.toHaveBeenCalled();
      expect(atm.loadMoney).not.toHaveBeenCalled();
      expect(repository.save).not.toHaveBeenCalled();
    });

    it('should neither load nor save when the operation was recorded while it waited for the lock', async () => {
      moneyLoads.tryRecord.mockResolvedValueOnce(false);

      await expect(service.loadMoney(atm.id, money, operationId)).resolves.toBeUndefined();

      expect(repository.findOne).toHaveBeenCalledExactlyOnceWith(atm.id, { lock: true });
      expect(atm.loadMoney).not.toHaveBeenCalled();
      expect(repository.save).not.toHaveBeenCalled();
    });

    it('should record nothing when the atm is not found', async () => {
      repository.findOne.mockResolvedValueOnce(null);

      await expect(service.loadMoney(atm.id, money, operationId)).rejects.toThrow(NotFoundException);

      expect(moneyLoads.tryRecord).not.toHaveBeenCalled();
      expect(atm.loadMoney).not.toHaveBeenCalled();
      expect(repository.save).not.toHaveBeenCalled();
    });

    it('should fail without locking the atm when the receipts cannot be read', async () => {
      moneyLoads.exists.mockRejectedValueOnce(new Error('connection lost'));

      await expect(service.loadMoney(atm.id, money, operationId)).rejects.toThrow('connection lost');

      expect(repository.findOne).not.toHaveBeenCalled();
      expect(repository.save).not.toHaveBeenCalled();
    });

    it('should fail without loading the money when the operation cannot be recorded', async () => {
      moneyLoads.tryRecord.mockRejectedValueOnce(new Error('connection lost'));

      await expect(service.loadMoney(atm.id, money, operationId)).rejects.toThrow('connection lost');

      expect(atm.loadMoney).not.toHaveBeenCalled();
      expect(repository.save).not.toHaveBeenCalled();
    });
  });
});
