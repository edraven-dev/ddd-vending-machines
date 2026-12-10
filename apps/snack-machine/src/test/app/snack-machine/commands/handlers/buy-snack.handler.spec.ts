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
  let handler: BuySnackHandler;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [BuySnackHandler, { provide: SnackMachineRepository, useValue: repositoryMock }],
    }).compile();

    handler = module.get<BuySnackHandler>(BuySnackHandler);
  });

  describe('#execute', () => {
    it('should call snackMachineRepository.findOne with correct id', async () => {
      const id = snackMachine.id;
      const position = 1;

      await handler.execute(new BuySnackCommand(id, position));

      expect(repositoryMock.findOne).toHaveBeenCalledWith(id);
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
  });
});
