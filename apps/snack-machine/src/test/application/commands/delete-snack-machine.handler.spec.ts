import { Test, TestingModule } from '@nestjs/testing';
import { AggregateType, SnackMachineDeletedEvent } from '@vending-machines/events';
import { Id } from '@vending-machines/shared';
import { UnitOfWork } from '@vending-machines/shared/application';
import { DeleteSnackMachineCommand } from '../../../application/commands/delete-snack-machine.command';
import { DeleteSnackMachineHandler } from '../../../application/commands/delete-snack-machine.handler';
import { SnackMachine } from '../../../domain/snack-machine';
import { SnackMachineRepository } from '../../../domain/snack-machine.repository';

describe('DeleteSnackMachineHandler', () => {
  const snackMachine = new SnackMachine(Id.generate(), 1);
  const repositoryMock = {
    findOne: vi.fn<SnackMachineRepository['findOne']>(async () => snackMachine),
    delete: vi.fn<SnackMachineRepository['delete']>(),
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
  let handler: DeleteSnackMachineHandler;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DeleteSnackMachineHandler,
        { provide: UnitOfWork, useValue: { run: transactional } },
        { provide: SnackMachineRepository, useValue: repositoryMock },
      ],
    }).compile();

    handler = module.get<DeleteSnackMachineHandler>(DeleteSnackMachineHandler);
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  describe('#execute', () => {
    it('should call snackMachineRepository.findOne with proper id and lock the snack machine', async () => {
      await handler.execute(new DeleteSnackMachineCommand(snackMachine.id));

      expect(repositoryMock.findOne).toHaveBeenCalledWith(snackMachine.id, { lock: true });
    });

    it('should resolve without deleting if SnackMachine not found', async () => {
      repositoryMock.findOne.mockResolvedValueOnce(null);

      await expect(handler.execute(new DeleteSnackMachineCommand(snackMachine.id))).resolves.toBeUndefined();
      expect(repositoryMock.delete).not.toHaveBeenCalled();
    });

    it('should delete the snack machine holding its SnackMachineDeletedEvent', async () => {
      const found = new SnackMachine(Id.generate(), 1);
      repositoryMock.findOne.mockResolvedValueOnce(found);
      let eventsAtDelete: unknown[] = [];
      repositoryMock.delete.mockImplementationOnce((deleted) => {
        eventsAtDelete = [...deleted.getUncommittedEvents()];
      });

      await handler.execute(new DeleteSnackMachineCommand(found.id));

      expect(repositoryMock.delete).toHaveBeenCalledOnce();
      expect(repositoryMock.delete).toHaveBeenCalledWith(found);
      expect(eventsAtDelete).toEqual([expect.any(SnackMachineDeletedEvent)]);
      expect(eventsAtDelete).toMatchObject([
        { aggregateId: found.id.value, aggregateType: AggregateType.SnackMachine },
      ]);
    });

    it('should fail when the delete fails', async () => {
      repositoryMock.delete.mockRejectedValueOnce(new Error('connection lost'));

      await expect(handler.execute(new DeleteSnackMachineCommand(snackMachine.id))).rejects.toThrow('connection lost');
    });

    it('should lock and delete the snack machine in one transaction', async () => {
      const inTransactionAt: boolean[] = [];
      repositoryMock.findOne.mockImplementationOnce(async () => {
        inTransactionAt.push(inTransaction);
        return snackMachine;
      });
      repositoryMock.delete.mockImplementationOnce(async () => {
        inTransactionAt.push(inTransaction);
      });

      await handler.execute(new DeleteSnackMachineCommand(snackMachine.id));

      expect(transactional).toHaveBeenCalledOnce();
      expect(inTransactionAt).toEqual([true, true]);
    });
  });
});
