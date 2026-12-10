import { MikroORM } from '@mikro-orm/core';
import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Id } from '@vending-machines/shared';
import Currency from 'currency.js';
import { LoadSnacksHandler } from '../../../../../app/snack-machine/commands/handlers/load-snacks.handler';
import { LoadSnacksCommand } from '../../../../../app/snack-machine/commands/impl/load-snacks.command';
import type { SnackMachine } from '../../../../../app/snack-machine/snack-machine';
import { SnackMachineRepository } from '../../../../../app/snack-machine/snack-machine.repository.interface';
import { SnackPile } from '../../../../../app/snack-machine/snack-pile';
import { Snack } from '../../../../../app/snack/snack';

describe('LoadSnacksHandler', () => {
  const snackPile = new SnackPile(Snack.Chocolate, 10, new Currency(1));
  const snackMachine = {
    id: Id.generate(),
    getSnackPile: vi.fn<SnackMachine['getSnackPile']>(() => snackPile),
    loadSnacks: vi.fn<SnackMachine['loadSnacks']>(),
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
  let handler: LoadSnacksHandler;

  beforeAll(async () => {
    const orm = Object.setPrototypeOf({ em: { name: 'default', fork: () => ({}), transactional } }, MikroORM.prototype);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        LoadSnacksHandler,
        { provide: MikroORM, useValue: orm },
        { provide: SnackMachineRepository, useValue: repositoryMock },
      ],
    }).compile();

    handler = module.get<LoadSnacksHandler>(LoadSnacksHandler);
  });

  describe('#execute', () => {
    it('should call snackMachineRepository.findOne with correct id and lock the snack machine', async () => {
      const id = snackMachine.id;
      const position = 1;
      const quantity = 10;

      await handler.execute(new LoadSnacksCommand(id, position, quantity));

      expect(repositoryMock.findOne).toHaveBeenCalledWith(id, { lock: true });
    });

    it('should throw NotFoundException if SnackMachine not found', async () => {
      repositoryMock.findOne.mockResolvedValueOnce(null);
      const id = snackMachine.id;
      const position = 1;
      const quantity = 10;

      await expect(handler.execute(new LoadSnacksCommand(id, position, quantity))).rejects.toThrow(NotFoundException);
    });

    it('should get snack pile at correct position', async () => {
      const id = snackMachine.id;
      const position = 1;
      const quantity = 10;

      await handler.execute(new LoadSnacksCommand(id, position, quantity));

      expect(snackMachine.getSnackPile).toHaveBeenCalledWith(position);
    });

    it('should add quantity to snack pile', async () => {
      const spy = vi.spyOn(snackPile, 'addQuantity');
      const id = snackMachine.id;
      const position = 1;
      const quantity = 10;

      await handler.execute(new LoadSnacksCommand(id, position, quantity));

      expect(spy).toHaveBeenCalledWith(quantity);
    });

    it('should load snacks at correct position', async () => {
      const id = snackMachine.id;
      const position = 1;
      const quantity = 10;
      const snackPileWithAddedQuantity = snackPile.addQuantity(quantity);

      await handler.execute(new LoadSnacksCommand(id, position, quantity));

      expect(snackMachine.loadSnacks).toHaveBeenCalledWith(position, snackPileWithAddedQuantity);
    });

    it('should save snack machine with correct data', async () => {
      const id = snackMachine.id;
      const position = 1;
      const quantity = 10;

      await handler.execute(new LoadSnacksCommand(id, position, quantity));

      expect(repositoryMock.save).toHaveBeenCalledWith(snackMachine);
    });

    it('should save the snack machine after loading the snacks, so that its event is staged', async () => {
      await handler.execute(new LoadSnacksCommand(snackMachine.id, 1, 10));

      expect(snackMachine.loadSnacks.mock.invocationCallOrder[0]).toBeLessThan(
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

      await handler.execute(new LoadSnacksCommand(snackMachine.id, 1, 10));

      expect(transactional).toHaveBeenCalledOnce();
      expect(inTransactionAt).toEqual([true, true]);
    });
  });
});
