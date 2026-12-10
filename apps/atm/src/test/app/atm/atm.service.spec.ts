import { MikroORM } from '@mikro-orm/core';
import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Id, Money } from '@vending-machines/shared';
import type { Atm } from '../../../app/atm/atm';
import { AtmRepository } from '../../../app/atm/atm.repository.interface';
import { AtmService } from '../../../app/atm/atm.service';

describe('AtmService', () => {
  const atm = { id: Id.generate(), loadMoney: vi.fn<Atm['loadMoney']>() };
  const repository = {
    findOne: vi.fn<(id: Id, options?: { lock?: boolean }) => Promise<typeof atm | null>>(async () => atm),
    save: vi.fn<AtmRepository['save']>(),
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
      providers: [AtmService, { provide: MikroORM, useValue: orm }, { provide: AtmRepository, useValue: repository }],
    }).compile();

    service = module.get<AtmService>(AtmService);
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  describe('#loadMoney', () => {
    it('should lock the atm with the correct id while reading it', async () => {
      const money = new Money(1, 1, 1, 1, 1, 1);

      await service.loadMoney(atm.id, money);

      expect(repository.findOne).toHaveBeenCalledExactlyOnceWith(atm.id, { lock: true });
    });

    it('should throw error if atm not found', async () => {
      repository.findOne.mockResolvedValueOnce(null);
      const money = new Money(1, 1, 1, 1, 1, 1);

      await expect(service.loadMoney(atm.id, money)).rejects.toThrow(NotFoundException);
    });

    it('should call atm.loadMoney with correct money', async () => {
      const money = new Money(1, 1, 1, 1, 1, 1);

      await service.loadMoney(atm.id, money);

      expect(atm.loadMoney).toHaveBeenCalledWith(money);
    });

    it('should call repository.save with correct atm', async () => {
      const money = new Money(1, 1, 1, 1, 1, 1);

      await service.loadMoney(atm.id, money);

      expect(repository.save).toHaveBeenCalledWith(atm);
    });

    it('should save the atm after loading the money, so that its event is saved with it', async () => {
      const money = new Money(1, 1, 1, 1, 1, 1);

      await service.loadMoney(atm.id, money);

      expect(atm.loadMoney.mock.invocationCallOrder[0]).toBeLessThan(repository.save.mock.invocationCallOrder[0]);
    });

    it('should read the atm with its lock and save it in one transaction', async () => {
      const inTransactionAt: boolean[] = [];
      repository.findOne.mockImplementationOnce(async () => {
        inTransactionAt.push(inTransaction);
        return atm;
      });
      repository.save.mockImplementationOnce(async () => {
        inTransactionAt.push(inTransaction);
      });

      await service.loadMoney(atm.id, new Money(1, 1, 1, 1, 1, 1));

      expect(inTransactionAt).toEqual([true, true]);
      expect(transactional).toHaveBeenCalledOnce();
    });

    it('should fail when the transaction fails', async () => {
      repository.save.mockRejectedValueOnce(new Error('connection lost'));

      await expect(service.loadMoney(atm.id, new Money(1, 1, 1, 1, 1, 1))).rejects.toThrow('connection lost');
    });
  });
});
