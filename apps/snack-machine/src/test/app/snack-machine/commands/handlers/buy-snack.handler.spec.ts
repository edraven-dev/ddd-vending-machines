import { MikroORM } from '@mikro-orm/core';
import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Id } from '@vending-machines/shared';
import { BuySnackHandler } from '../../../../../app/snack-machine/commands/handlers/buy-snack.handler';
import { BuySnackCommand } from '../../../../../app/snack-machine/commands/impl/buy-snack.command';
import type { SnackMachine } from '../../../../../app/snack-machine/snack-machine';
import { SnackMachineRepository } from '../../../../../app/snack-machine/snack-machine.repository.interface';

describe('BuySnackHandler', () => {
  const snackMachine = {
    id: Id.generate(),
    buySnack: vi.fn<SnackMachine['buySnack']>(),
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
  let handler: BuySnackHandler;

  beforeAll(async () => {
    const orm = Object.setPrototypeOf({ em: { name: 'default', fork: () => ({}), transactional } }, MikroORM.prototype);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BuySnackHandler,
        { provide: MikroORM, useValue: orm },
        { provide: SnackMachineRepository, useValue: repositoryMock },
      ],
    }).compile();

    handler = module.get<BuySnackHandler>(BuySnackHandler);
  });

  describe('#execute', () => {
    it('should call snackMachineRepository.findOne with correct id and lock the snack machine', async () => {
      const id = snackMachine.id;
      const position = 1;

      await handler.execute(new BuySnackCommand(id, position));

      expect(repositoryMock.findOne).toHaveBeenCalledWith(id, { lock: true });
    });

    it('should throw NotFoundException if SnackMachine not found', async () => {
      repositoryMock.findOne.mockResolvedValueOnce(null);
      const id = snackMachine.id;
      const position = 1;

      await expect(handler.execute(new BuySnackCommand(id, position))).rejects.toThrow(NotFoundException);
    });

    it('should call snackMachine.buySnack', async () => {
      const id = snackMachine.id;
      const position = 1;

      await handler.execute(new BuySnackCommand(id, position));

      expect(snackMachine.buySnack).toHaveBeenCalled();
    });

    it('should call snackMachineRepository.save with proper data', async () => {
      const id = snackMachine.id;
      const position = 1;

      await handler.execute(new BuySnackCommand(id, position));

      expect(repositoryMock.save).toHaveBeenCalledWith(snackMachine);
    });

    it('should save the snack machine after buying the snack, so that its event is staged', async () => {
      await handler.execute(new BuySnackCommand(snackMachine.id, 1));

      expect(snackMachine.buySnack.mock.invocationCallOrder[0]).toBeLessThan(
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

      await handler.execute(new BuySnackCommand(snackMachine.id, 1));

      expect(transactional).toHaveBeenCalledOnce();
      expect(inTransactionAt).toEqual([true, true]);
    });
  });
});
