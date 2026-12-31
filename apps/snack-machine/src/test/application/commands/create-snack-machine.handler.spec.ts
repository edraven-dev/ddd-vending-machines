import { Test, TestingModule } from '@nestjs/testing';
import { Id, Money } from '@vending-machines/shared';
import { UnitOfWork } from '@vending-machines/shared/application';
import { CreateSnackMachineCommand } from '../../../application/commands/create-snack-machine.command';
import { CreateSnackMachineHandler } from '../../../application/commands/create-snack-machine.handler';
import { SnackMachineCreations } from '../../../application/ports/snack-machine-creations';
import { SnackMachine } from '../../../domain/snack-machine';
import { SnackMachineFactory } from '../../../domain/snack-machine.factory';
import { SnackMachineRepository } from '../../../domain/snack-machine.repository';

describe('CreateSnackMachineHandler', () => {
  const operationId = Id.generate();
  const snackMachine = new SnackMachine(Id.generate());
  const factoryMock = { create: vi.fn<SnackMachineFactory['create']>(() => snackMachine) };
  const repositoryMock = { save: vi.fn<SnackMachineRepository['save']>() };
  const creationsMock = {
    record: vi.fn<SnackMachineCreations['record']>((_operationId, snackMachineId) => snackMachineId),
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
  let handler: CreateSnackMachineHandler;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CreateSnackMachineHandler,
        { provide: UnitOfWork, useValue: { run: transactional } },
        { provide: SnackMachineFactory, useValue: factoryMock },
        { provide: SnackMachineRepository, useValue: repositoryMock },
        { provide: SnackMachineCreations, useValue: creationsMock },
      ],
    }).compile();

    handler = module.get<CreateSnackMachineHandler>(CreateSnackMachineHandler);
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  describe('#execute', () => {
    it('should record the operation with a new Snack Machine and return the id of the Snack Machine', async () => {
      await expect(handler.execute(new CreateSnackMachineCommand(operationId))).resolves.toBe(snackMachine.id);

      expect(factoryMock.create).toHaveBeenCalledWith();
      expect(creationsMock.record).toHaveBeenCalledWith(operationId, snackMachine.id);
    });

    it('should return the id of the Snack Machine that the operation has already created and save nothing', async () => {
      const existingId = Id.generate();
      creationsMock.record.mockReturnValueOnce(existingId);

      await expect(handler.execute(new CreateSnackMachineCommand(operationId))).resolves.toBe(existingId);

      expect(repositoryMock.save).not.toHaveBeenCalled();
    });

    it('should load money into Snack Machine', async () => {
      const spy = vi.spyOn(SnackMachine.prototype, 'loadMoney');

      await handler.execute(new CreateSnackMachineCommand(operationId));

      expect(spy).toHaveBeenCalledWith(new Money(10, 10, 10, 10, 10, 10));
    });

    it('should load snacks into snack machine 3 times', async () => {
      const spy = vi.spyOn(SnackMachine.prototype, 'loadSnacks');

      await handler.execute(new CreateSnackMachineCommand(operationId));

      expect(spy).toHaveBeenCalledTimes(3);
    });

    it('should save Snack Machine to repository', async () => {
      vi.spyOn(SnackMachine.prototype, 'loadSnacks').mockImplementationOnce(vi.fn());

      await handler.execute(new CreateSnackMachineCommand(operationId));

      expect(repositoryMock.save).toHaveBeenCalledTimes(1);
      expect(repositoryMock.save).toHaveBeenCalledWith(snackMachine);
    });

    it('should record the operation and save Snack Machine in one transaction', async () => {
      const inTransactionAt: boolean[] = [];
      creationsMock.record.mockImplementationOnce((_operationId, snackMachineId) => {
        inTransactionAt.push(inTransaction);
        return snackMachineId;
      });
      repositoryMock.save.mockImplementationOnce(async () => {
        inTransactionAt.push(inTransaction);
      });

      await handler.execute(new CreateSnackMachineCommand(operationId));

      expect(transactional).toHaveBeenCalledOnce();
      expect(inTransactionAt).toEqual([true, true]);
    });

    it('should fail the command when saving the Snack Machine fails', async () => {
      repositoryMock.save.mockRejectedValueOnce(new Error('connection lost'));

      await expect(handler.execute(new CreateSnackMachineCommand(operationId))).rejects.toThrow('connection lost');

      expect(transactional).toHaveBeenCalledOnce();
    });
  });
});
