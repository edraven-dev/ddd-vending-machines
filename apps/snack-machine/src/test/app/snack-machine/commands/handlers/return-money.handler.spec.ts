import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Id } from '@vending-machines/shared';
import { ReturnMoneyHandler } from '../../../../../app/snack-machine/commands/handlers/return-money.handler';
import { ReturnMoneyCommand } from '../../../../../app/snack-machine/commands/impl/return-money.command';
import type { SnackMachine } from '../../../../../app/snack-machine/snack-machine';
import { SnackMachineRepository } from '../../../../../app/snack-machine/snack-machine.repository.interface';

describe('ReturnMoneyHandler', () => {
  const snackMachine = {
    id: Id.generate(),
    returnMoney: vi.fn<SnackMachine['returnMoney']>(),
  };
  const repositoryMock = {
    findOne: vi.fn<() => Promise<typeof snackMachine | null>>(async () => snackMachine),
    save: vi.fn<SnackMachineRepository['save']>(),
  };
  let handler: ReturnMoneyHandler;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [ReturnMoneyHandler, { provide: SnackMachineRepository, useValue: repositoryMock }],
    }).compile();

    handler = module.get<ReturnMoneyHandler>(ReturnMoneyHandler);
  });

  describe('#execute', () => {
    it('should call snackMachineRepository.findOne with correct id', async () => {
      const id = snackMachine.id;

      await handler.execute(new ReturnMoneyCommand(id));

      expect(repositoryMock.findOne).toHaveBeenCalledWith(id);
    });

    it('should throw NotFoundException if SnackMachine not found', async () => {
      repositoryMock.findOne.mockResolvedValueOnce(null);
      const id = snackMachine.id;

      await expect(handler.execute(new ReturnMoneyCommand(id))).rejects.toThrow(NotFoundException);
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
  });
});
