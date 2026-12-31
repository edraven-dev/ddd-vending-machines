import { Test, TestingModule } from '@nestjs/testing';
import { Id, Money } from '@vending-machines/shared';
import { UnitOfWork } from '@vending-machines/shared/application';
import { CreateAtmCommand } from '../../../application/commands/create-atm.command';
import { CreateAtmHandler } from '../../../application/commands/create-atm.handler';
import { AtmCreations } from '../../../application/ports/atm-creations';
import { Atm } from '../../../domain/atm';
import { AtmFactory } from '../../../domain/atm.factory';
import { AtmRepository } from '../../../domain/atm.repository';

describe('CreateAtmHandler', () => {
  const operationId = Id.generate();
  const atm = new Atm(Id.generate());
  const factory = { create: vi.fn<AtmFactory['create']>(() => atm) };
  const atmRepository = { save: vi.fn<AtmRepository['save']>() };
  const atmCreations = { record: vi.fn<AtmCreations['record']>((_operationId, atmId) => atmId) };
  let inTransaction = false;
  const transactional = vi.fn<(callback: () => Promise<unknown>) => Promise<unknown>>(async (callback) => {
    inTransaction = true;
    try {
      return await callback();
    } finally {
      inTransaction = false;
    }
  });
  let handler: CreateAtmHandler;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CreateAtmHandler,
        { provide: UnitOfWork, useValue: { run: transactional } },
        { provide: AtmFactory, useValue: factory },
        { provide: AtmRepository, useValue: atmRepository },
        { provide: AtmCreations, useValue: atmCreations },
      ],
    }).compile();

    handler = module.get<CreateAtmHandler>(CreateAtmHandler);
  });

  describe('#execute', () => {
    it('should record the operation with a new ATM and return the id of the ATM', async () => {
      await expect(handler.execute(new CreateAtmCommand(operationId))).resolves.toBe(atm.id);

      expect(factory.create).toHaveBeenCalledWith();
      expect(atmCreations.record).toHaveBeenCalledWith(operationId, atm.id);
    });

    it('should return the id of the ATM that the operation has already created and save nothing', async () => {
      const existingId = Id.generate();
      atmCreations.record.mockReturnValueOnce(existingId);

      await expect(handler.execute(new CreateAtmCommand(operationId))).resolves.toBe(existingId);

      expect(atmRepository.save).not.toHaveBeenCalled();
    });

    it('should load money into ATM', async () => {
      const loadMoney = vi.spyOn(Atm.prototype, 'loadMoney');

      await handler.execute(new CreateAtmCommand(operationId));

      expect(loadMoney).toHaveBeenCalledWith(new Money(100, 100, 100, 100, 100, 100));
    });

    it('should save ATM to repository', async () => {
      await handler.execute(new CreateAtmCommand(operationId));

      expect(atmRepository.save).toHaveBeenCalledWith(atm);
    });

    it('should save ATM after loading its money, so that its events are saved with it', async () => {
      const loadMoney = vi.spyOn(Atm.prototype, 'loadMoney');

      await handler.execute(new CreateAtmCommand(operationId));

      expect(loadMoney.mock.invocationCallOrder[0]).toBeLessThan(atmRepository.save.mock.invocationCallOrder[0]);
    });

    it('should record the operation and save ATM in one transaction', async () => {
      const inTransactionAt: boolean[] = [];
      atmCreations.record.mockImplementationOnce((_operationId, atmId) => {
        inTransactionAt.push(inTransaction);
        return atmId;
      });
      atmRepository.save.mockImplementationOnce(async () => {
        inTransactionAt.push(inTransaction);
      });

      await handler.execute(new CreateAtmCommand(operationId));

      expect(inTransactionAt).toEqual([true, true]);
      expect(transactional).toHaveBeenCalledOnce();
    });

    it('should fail the command when the transaction fails', async () => {
      atmRepository.save.mockRejectedValueOnce(new Error('connection lost'));

      await expect(handler.execute(new CreateAtmCommand(operationId))).rejects.toThrow('connection lost');
    });
  });
});
