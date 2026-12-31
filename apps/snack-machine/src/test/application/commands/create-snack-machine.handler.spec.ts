import { Test, TestingModule } from '@nestjs/testing';
import { Id, Money } from '@vending-machines/shared';
import { UnitOfWork } from '@vending-machines/shared/application';
import { CreateSnackMachineCommand } from '../../../application/commands/create-snack-machine.command';
import { CreateSnackMachineHandler } from '../../../application/commands/create-snack-machine.handler';
import { SnackMachine } from '../../../domain/snack-machine';
import { SnackMachineFactory } from '../../../domain/snack-machine.factory';
import { SnackMachineRepository } from '../../../domain/snack-machine.repository';

describe('CreateSnackMachineHandler', () => {
  const snackMachine = new SnackMachine(Id.generate(), 1);
  const factoryMock = { create: vi.fn<SnackMachineFactory['create']>(() => snackMachine) };
  const repositoryMock = { add: vi.fn<SnackMachineRepository['add']>() };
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
    it('should create Snack Machine entity', async () => {
      const id = snackMachine.id;

      await handler.execute(new CreateSnackMachineCommand(id, 2));

      expect(factoryMock.create).toHaveBeenCalledWith(id, 2);
    });

    it('should load money into Snack Machine', async () => {
      const spy = vi.spyOn(SnackMachine.prototype, 'loadMoney');
      const id = snackMachine.id;

      await handler.execute(new CreateSnackMachineCommand(id, 1));

      expect(spy).toHaveBeenCalledWith(new Money(10, 10, 10, 10, 10, 10));
    });

    it('should load snacks into snack machine 3 times', async () => {
      const spy = vi.spyOn(SnackMachine.prototype, 'loadSnacks');
      const id = snackMachine.id;

      await handler.execute(new CreateSnackMachineCommand(id, 1));

      expect(spy).toHaveBeenCalledTimes(3);
    });

    it('should add Snack Machine to repository', async () => {
      vi.spyOn(SnackMachine.prototype, 'loadSnacks').mockImplementationOnce(vi.fn());
      const id = snackMachine.id;

      await handler.execute(new CreateSnackMachineCommand(id, 1));

      expect(repositoryMock.add).toHaveBeenCalledTimes(1);
      expect(repositoryMock.add).toHaveBeenCalledWith(snackMachine);
    });

    it('should add Snack Machine in a transaction', async () => {
      const inTransactionAt: boolean[] = [];
      repositoryMock.add.mockImplementationOnce(async () => {
        inTransactionAt.push(inTransaction);
      });

      await handler.execute(new CreateSnackMachineCommand(snackMachine.id, 1));

      expect(transactional).toHaveBeenCalledOnce();
      expect(inTransactionAt).toEqual([true]);
    });

    it('should fail the command when adding the Snack Machine fails', async () => {
      repositoryMock.add.mockRejectedValueOnce(new Error('connection lost'));

      await expect(handler.execute(new CreateSnackMachineCommand(snackMachine.id, 1))).rejects.toThrow(
        'connection lost',
      );

      expect(transactional).toHaveBeenCalledOnce();
    });
  });
});
