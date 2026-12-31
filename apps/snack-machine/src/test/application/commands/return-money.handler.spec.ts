import { Test, TestingModule } from '@nestjs/testing';
import { Id, Money } from '@vending-machines/shared';
import { EntityNotFoundException, UnitOfWork } from '@vending-machines/shared/application';
import { ReturnMoneyCommand } from '../../../application/commands/return-money.command';
import { ReturnMoneyHandler } from '../../../application/commands/return-money.handler';
import type { SnackMachine } from '../../../domain/snack-machine';
import { SnackMachineRepository } from '../../../domain/snack-machine.repository';

describe('ReturnMoneyHandler', () => {
  const snackMachine = {
    id: Id.generate(),
    returnMoney: vi.fn<SnackMachine['returnMoney']>(),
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
  let handler: ReturnMoneyHandler;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReturnMoneyHandler,
        { provide: UnitOfWork, useValue: { run: transactional } },
        { provide: SnackMachineRepository, useValue: repositoryMock },
      ],
    }).compile();

    handler = module.get<ReturnMoneyHandler>(ReturnMoneyHandler);
  });

  describe('#execute', () => {
    it('should call snackMachineRepository.findOne with correct id and lock the snack machine', async () => {
      const id = snackMachine.id;

      await handler.execute(new ReturnMoneyCommand(id));

      expect(repositoryMock.findOne).toHaveBeenCalledWith(id, { lock: true });
    });

    it('should throw EntityNotFoundException if SnackMachine not found', async () => {
      repositoryMock.findOne.mockResolvedValueOnce(null);
      const id = snackMachine.id;

      await expect(handler.execute(new ReturnMoneyCommand(id))).rejects.toThrow(EntityNotFoundException);
    });

    it('should call snackMachine.returnMoney', async () => {
      const id = snackMachine.id;

      await handler.execute(new ReturnMoneyCommand(id));

      expect(snackMachine.returnMoney).toHaveBeenCalled();
    });

    it('should call snackMachineRepository.save with proper data', async () => {
      const id = snackMachine.id;

      await handler.execute(new ReturnMoneyCommand(id));

      expect(repositoryMock.save).toHaveBeenCalledWith(snackMachine);
    });

    it('should save the snack machine after returning the money, so that its event is staged', async () => {
      await handler.execute(new ReturnMoneyCommand(snackMachine.id));

      expect(snackMachine.returnMoney.mock.invocationCallOrder[0]).toBeLessThan(
        repositoryMock.save.mock.invocationCallOrder[0],
      );
    });

    it('should return the money that comes out', async () => {
      snackMachine.returnMoney.mockReturnValueOnce(Money.Quarter);

      await expect(handler.execute(new ReturnMoneyCommand(snackMachine.id))).resolves.toBe(Money.Quarter);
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

      await handler.execute(new ReturnMoneyCommand(snackMachine.id));

      expect(transactional).toHaveBeenCalledOnce();
      expect(inTransactionAt).toEqual([true, true]);
    });
  });
});
