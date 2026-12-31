import { Test, TestingModule } from '@nestjs/testing';
import { Id, Money } from '@vending-machines/shared';
import { UnitOfWork } from '@vending-machines/shared/application';
import { CreateSnackMachineHandler } from '../../../application/commands/create-snack-machine.handler';
import { SnackMachine } from '../../../domain/snack-machine';
import { SnackMachineFactory } from '../../../domain/snack-machine.factory';
import { SnackMachineRepository } from '../../../domain/snack-machine.repository';

describe('CreateSnackMachineHandler', () => {
  const snackMachine = new SnackMachine(Id.generate());
  const factoryMock = { create: vi.fn<SnackMachineFactory['create']>(() => snackMachine) };
  const repositoryMock = { save: vi.fn<SnackMachineRepository['save']>() };
  let inTransaction = false;
  const transactional = vi.fn<(callback: () => Promise<unknown>) => Promise<unknown>>(async (callback) => {
    inTransaction = true;
    try {
      return await callback();
    } finally {
      inTransaction = false;
    }
  });
  let handler: CreateSnackMachineHandler;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CreateSnackMachineHandler,
        { provide: UnitOfWork, useValue: { run: transactional } },
        { provide: SnackMachineFactory, useValue: factoryMock },
        { provide: SnackMachineRepository, useValue: repositoryMock },
      ],
    }).compile();

    handler = module.get<CreateSnackMachineHandler>(CreateSnackMachineHandler);
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  describe('#execute', () => {
    it('should return the id of the new Snack Machine', async () => {
      await expect(handler.execute()).resolves.toBe(snackMachine.id);
    });

    it('should load money into Snack Machine', async () => {
      const spy = vi.spyOn(SnackMachine.prototype, 'loadMoney');

      await handler.execute();

      expect(spy).toHaveBeenCalledWith(new Money(10, 10, 10, 10, 10, 10));
    });

    it('should load snacks into snack machine 3 times', async () => {
      const spy = vi.spyOn(SnackMachine.prototype, 'loadSnacks');

      await handler.execute();

      expect(spy).toHaveBeenCalledTimes(3);
    });

    it('should save Snack Machine with repository', async () => {
      vi.spyOn(SnackMachine.prototype, 'loadSnacks').mockImplementationOnce(vi.fn());

      await handler.execute();

      expect(repositoryMock.save).toHaveBeenCalledTimes(1);
      expect(repositoryMock.save).toHaveBeenCalledWith(snackMachine);
    });

    it('should save Snack Machine in a transaction', async () => {
      let savedInTransaction = false;
      repositoryMock.save.mockImplementationOnce(() => {
        savedInTransaction = inTransaction;
      });

      await handler.execute();

      expect(savedInTransaction).toBe(true);
    });

    it('should fail the command when saving the Snack Machine fails', async () => {
      repositoryMock.save.mockRejectedValueOnce(new Error('connection lost'));

      await expect(handler.execute()).rejects.toThrow('connection lost');

      expect(transactional).toHaveBeenCalledOnce();
    });
  });
});
