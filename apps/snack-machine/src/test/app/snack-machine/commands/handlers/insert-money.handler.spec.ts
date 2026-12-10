import { MikroORM } from '@mikro-orm/core';
import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Id, Money } from '@vending-machines/shared';
import { InsertMoneyHandler } from '../../../../../app/snack-machine/commands/handlers/insert-money.handler';
import { InsertMoneyCommand } from '../../../../../app/snack-machine/commands/impl/insert-money.command';
import type { SnackMachine } from '../../../../../app/snack-machine/snack-machine';
import { SnackMachineRepository } from '../../../../../app/snack-machine/snack-machine.repository.interface';

describe('InsertMoneyHandler', () => {
  const snackMachine = {
    id: Id.generate(),
    insertMoney: vi.fn<SnackMachine['insertMoney']>(),
  };
  const repositoryMock = {
    findOne: vi.fn<() => Promise<typeof snackMachine | null>>(async () => snackMachine),
    save: vi.fn<SnackMachineRepository['save']>(),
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
  let handler: InsertMoneyHandler;

  beforeAll(async () => {
    const orm = Object.setPrototypeOf({ em: { name: 'default', fork: () => ({}), transactional } }, MikroORM.prototype);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        InsertMoneyHandler,
        { provide: MikroORM, useValue: orm },
        { provide: SnackMachineRepository, useValue: repositoryMock },
      ],
    }).compile();

    handler = module.get<InsertMoneyHandler>(InsertMoneyHandler);
  });

  describe('#execute', () => {
    it('should call snackMachineRepository.findOne with correct id and lock the snack machine', async () => {
      const id = snackMachine.id;
      const money = Money.Dollar;

      await handler.execute(new InsertMoneyCommand(id, money));

      expect(repositoryMock.findOne).toHaveBeenCalledWith(id, { lock: true });
    });

    it('should throw NotFoundException if SnackMachine not found', async () => {
      repositoryMock.findOne.mockResolvedValueOnce(null);
      const id = snackMachine.id;
      const money = Money.Dollar;

      await expect(handler.execute(new InsertMoneyCommand(id, money))).rejects.toThrow(NotFoundException);
    });

    it('should call snackMachine.insertMoney', async () => {
      const id = snackMachine.id;
      const money = Money.Dollar;

      await handler.execute(new InsertMoneyCommand(id, money));

      expect(snackMachine.insertMoney).toHaveBeenCalled();
    });

    it('should call snackMachineRepository.save with proper data', async () => {
      const id = snackMachine.id;
      const money = Money.Dollar;

      await handler.execute(new InsertMoneyCommand(id, money));

      expect(repositoryMock.save).toHaveBeenCalledWith(snackMachine);
    });

    it('should save the snack machine after inserting the money, so that its event is staged', async () => {
      await handler.execute(new InsertMoneyCommand(snackMachine.id, Money.Dollar));

      expect(snackMachine.insertMoney.mock.invocationCallOrder[0]).toBeLessThan(
        repositoryMock.save.mock.invocationCallOrder[0],
      );
    });

    it('should lock and save the snack machine in one transaction', async () => {
      const inTransactionAt: boolean[] = [];
      repositoryMock.findOne.mockImplementationOnce(async () => {
        inTransactionAt.push(inTransaction);
        return snackMachine;
      });
      repositoryMock.save.mockImplementationOnce(async () => {
        inTransactionAt.push(inTransaction);
      });

      await handler.execute(new InsertMoneyCommand(snackMachine.id, Money.Dollar));

      expect(transactional).toHaveBeenCalledOnce();
      expect(inTransactionAt).toEqual([true, true]);
    });
  });
});
