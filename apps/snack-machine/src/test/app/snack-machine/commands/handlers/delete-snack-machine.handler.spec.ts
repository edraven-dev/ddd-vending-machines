import { MikroORM } from '@mikro-orm/core';
import { Test, TestingModule } from '@nestjs/testing';
import { AggregateType, SnackMachineDeletedEvent } from '@vending-machines/events';
import { Id } from '@vending-machines/shared';
import { DeleteSnackMachineHandler } from '../../../../../app/snack-machine/commands/handlers/delete-snack-machine.handler';
import { DeleteSnackMachineCommand } from '../../../../../app/snack-machine/commands/impl/delete-snack-machine.command';
import { SnackMachine } from '../../../../../app/snack-machine/snack-machine';
import { SnackMachineRepository } from '../../../../../app/snack-machine/snack-machine.repository.interface';

describe('DeleteSnackMachineHandler', () => {
  const snackMachine = new SnackMachine(Id.generate());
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
    const orm = Object.setPrototypeOf({ em: { name: 'default', fork: () => ({}), transactional } }, MikroORM.prototype);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DeleteSnackMachineHandler,
        { provide: MikroORM, useValue: orm },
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
      const found = new SnackMachine(Id.generate());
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
