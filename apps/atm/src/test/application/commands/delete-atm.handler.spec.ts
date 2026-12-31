import { Test, TestingModule } from '@nestjs/testing';
import { AggregateType, AtmDeletedEvent } from '@vending-machines/events';
import { Id } from '@vending-machines/shared';
import { UnitOfWork } from '@vending-machines/shared/application';
import { DeleteAtmCommand } from '../../../application/commands/delete-atm.command';
import { DeleteAtmHandler } from '../../../application/commands/delete-atm.handler';
import { Atm } from '../../../domain/atm';
import { AtmRepository } from '../../../domain/atm.repository';

describe('DeleteAtmHandler', () => {
  const atm = new Atm(Id.generate(), 1);
  const repository = {
    findOne: vi.fn<AtmRepository['findOne']>(async () => atm),
    delete: vi.fn<AtmRepository['delete']>(),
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
  let handler: DeleteAtmHandler;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DeleteAtmHandler,
        { provide: UnitOfWork, useValue: { run: transactional } },
        { provide: AtmRepository, useValue: repository },
      ],
    }).compile();

    handler = module.get<DeleteAtmHandler>(DeleteAtmHandler);
  });

  describe('#execute', () => {
    it('should lock the atm with the proper id while reading it', async () => {
      await handler.execute(new DeleteAtmCommand(atm.id));

      expect(repository.findOne).toHaveBeenCalledExactlyOnceWith(atm.id, { lock: true });
    });

    it('should resolve without deleting if Atm not found', async () => {
      repository.findOne.mockResolvedValueOnce(null);

      await expect(handler.execute(new DeleteAtmCommand(atm.id))).resolves.toBeUndefined();
      expect(repository.delete).not.toHaveBeenCalled();
    });

    it('should delete the atm holding its AtmDeletedEvent', async () => {
      const found = new Atm(Id.generate(), 1);
      repository.findOne.mockResolvedValueOnce(found);
      const heldEvents: unknown[] = [];
      repository.delete.mockImplementationOnce(async (deleted) => {
        heldEvents.push(...deleted.getUncommittedEvents());
      });

      await handler.execute(new DeleteAtmCommand(found.id));

      expect(repository.delete).toHaveBeenCalledExactlyOnceWith(found);
      expect(heldEvents).toEqual([expect.any(AtmDeletedEvent)]);
      expect(heldEvents[0]).toMatchObject({ aggregateId: found.id.value, aggregateType: AggregateType.Atm });
    });

    it('should read the atm with its lock and delete it in one transaction', async () => {
      const inTransactionAt: boolean[] = [];
      repository.findOne.mockImplementationOnce(async () => {
        inTransactionAt.push(inTransaction);
        return atm;
      });
      repository.delete.mockImplementationOnce(async () => {
        inTransactionAt.push(inTransaction);
      });

      await handler.execute(new DeleteAtmCommand(atm.id));

      expect(inTransactionAt).toEqual([true, true]);
      expect(transactional).toHaveBeenCalledOnce();
    });

    it('should reject when the delete fails', async () => {
      repository.delete.mockRejectedValueOnce(new Error('connection lost'));

      await expect(handler.execute(new DeleteAtmCommand(atm.id))).rejects.toThrow('connection lost');
    });
  });
});
