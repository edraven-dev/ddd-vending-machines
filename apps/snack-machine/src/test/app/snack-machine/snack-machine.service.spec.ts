import { MikroORM } from '@mikro-orm/core';
import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Id, Money } from '@vending-machines/shared';
import type { SnackMachine } from '../../../app/snack-machine/snack-machine';
import { SnackMachineRepository } from '../../../app/snack-machine/snack-machine.repository.interface';
import { SnackMachineService } from '../../../app/snack-machine/snack-machine.service';

describe('SnackMachineService', () => {
  const snackMachine = {
    id: Id.generate(),
    unloadMoney: vi.fn<SnackMachine['unloadMoney']>(() => Money.TwentyDollar),
  };
  const repositoryMock = {
    findOne: vi.fn<() => Promise<typeof snackMachine | null>>(async () => snackMachine),
    save: vi.fn<SnackMachineRepository['save']>(),
  };
  let service: SnackMachineService;

  beforeAll(async () => {
    const orm = Object.setPrototypeOf({ em: { name: 'default', fork: () => ({}) } }, MikroORM.prototype);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SnackMachineService,
        { provide: MikroORM, useValue: orm },
        { provide: SnackMachineRepository, useValue: repositoryMock },
      ],
    }).compile();

    service = module.get<SnackMachineService>(SnackMachineService);
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  describe('#unloadMoney', () => {
    it('should call repository.findOne with correct id', async () => {
      await service.unloadMoney(snackMachine.id);

      expect(repositoryMock.findOne).toHaveBeenCalledWith(snackMachine.id);
    });

    it('should throw error if snackMachine not found', async () => {
      repositoryMock.findOne.mockResolvedValueOnce(null);

      await expect(service.unloadMoney(snackMachine.id)).rejects.toThrow(NotFoundException);
    });

    it('should call snackMachine.unloadMoney', async () => {
      await service.unloadMoney(snackMachine.id);

      expect(snackMachine.unloadMoney).toHaveBeenCalled();
    });

    it('should call repository.save with proper data', async () => {
      await service.unloadMoney(snackMachine.id);

      expect(repositoryMock.save).toHaveBeenCalledWith(snackMachine);
    });

    it('should save the snack machine after unloading its money, so that its event is staged', async () => {
      await service.unloadMoney(snackMachine.id);

      expect(snackMachine.unloadMoney.mock.invocationCallOrder[0]).toBeLessThan(
        repositoryMock.save.mock.invocationCallOrder[0],
      );
    });
  });
});
