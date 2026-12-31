import { Test, TestingModule } from '@nestjs/testing';
import { Id, Money } from '@vending-machines/shared';
import { EntityNotFoundException, UnitOfWork } from '@vending-machines/shared/application';
import { BuySnackCommand } from '../../../application/commands/buy-snack.command';
import { BuySnackHandler } from '../../../application/commands/buy-snack.handler';
import type { SnackMachine } from '../../../domain/snack-machine';
import { SnackMachineRepository } from '../../../domain/snack-machine.repository';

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
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BuySnackHandler,
        { provide: UnitOfWork, useValue: { run: transactional } },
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

    it('should throw EntityNotFoundException if SnackMachine not found', async () => {
      repositoryMock.findOne.mockResolvedValueOnce(null);
      const id = snackMachine.id;
      const position = 1;

      await expect(handler.execute(new BuySnackCommand(id, position))).rejects.toThrow(EntityNotFoundException);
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

    it('should return the change', async () => {
      snackMachine.buySnack.mockReturnValueOnce(Money.Quarter);

      await expect(handler.execute(new BuySnackCommand(snackMachine.id, 1))).resolves.toBe(Money.Quarter);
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
