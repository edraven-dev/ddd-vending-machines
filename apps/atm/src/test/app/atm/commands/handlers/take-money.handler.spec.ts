import { MikroORM } from '@mikro-orm/core';
import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Id } from '@vending-machines/shared';
import Currency from 'currency.js';
import type { Atm } from '../../../../../app/atm/atm';
import { AtmRepository } from '../../../../../app/atm/atm.repository.interface';
import { TakeMoneyHandler } from '../../../../../app/atm/commands/handlers/take-money.handler';
import { TakeMoneyCommand } from '../../../../../app/atm/commands/impl/take-money.command';

describe('TakeMoneyHandler', () => {
  const atm = { id: Id.generate(), takeMoney: vi.fn<Atm['takeMoney']>() };
  const atmRepository = {
    findOne: vi.fn<(id: Id, options?: { lock?: boolean }) => Promise<typeof atm | undefined>>(async () => atm),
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
  let handler: TakeMoneyHandler;

  beforeAll(async () => {
    const orm = Object.setPrototypeOf({ em: { name: 'default', fork: () => ({}), transactional } }, MikroORM.prototype);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TakeMoneyHandler,
        { provide: MikroORM, useValue: orm },
        { provide: AtmRepository, useValue: atmRepository },
      ],
    }).compile();

    handler = module.get<TakeMoneyHandler>(TakeMoneyHandler);
  });

  describe('#execute', () => {
    it('should lock the atm with the correct id while reading it', async () => {
      const id = atm.id;
      const amount = new Currency(1);

      await handler.execute(new TakeMoneyCommand(id, amount));

      expect(atmRepository.findOne).toHaveBeenCalledExactlyOnceWith(id, { lock: true });
    });

    it('should throw NotFoundException if Atm not found', async () => {
      atmRepository.findOne.mockResolvedValueOnce(undefined);
      const id = atm.id;
      const amount = new Currency(1);

      await expect(handler.execute(new TakeMoneyCommand(id, amount))).rejects.toThrow(NotFoundException);
    });

    it('should call atm.takeMoney', async () => {
      const id = atm.id;
      const amount = new Currency(1);

      await handler.execute(new TakeMoneyCommand(id, amount));

      expect(atm.takeMoney).toHaveBeenCalled();
    });

    it('should call atmRepository.save with proper data', async () => {
      const id = atm.id;
      const amount = new Currency(1);

      await handler.execute(new TakeMoneyCommand(id, amount));

      expect(atmRepository.save).toHaveBeenCalledWith(atm);
    });

    it('should save the atm after taking the money, so that its event is saved with it', async () => {
      const id = atm.id;
      const amount = new Currency(1);

      await handler.execute(new TakeMoneyCommand(id, amount));

      expect(atm.takeMoney.mock.invocationCallOrder[0]).toBeLessThan(atmRepository.save.mock.invocationCallOrder[0]);
    });

    it('should read the atm with its lock and save it in one transaction', async () => {
      const inTransactionAt: boolean[] = [];
      atmRepository.findOne.mockImplementationOnce(async () => {
        inTransactionAt.push(inTransaction);
        return atm;
      });
      atmRepository.save.mockImplementationOnce(async () => {
        inTransactionAt.push(inTransaction);
      });

      await handler.execute(new TakeMoneyCommand(atm.id, new Currency(1)));

      expect(inTransactionAt).toEqual([true, true]);
      expect(transactional).toHaveBeenCalledOnce();
    });

    it('should fail the command when the transaction fails', async () => {
      atmRepository.save.mockRejectedValueOnce(new Error('connection lost'));

      await expect(handler.execute(new TakeMoneyCommand(atm.id, new Currency(1)))).rejects.toThrow('connection lost');
    });
  });
});
