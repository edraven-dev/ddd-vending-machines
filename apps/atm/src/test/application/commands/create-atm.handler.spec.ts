import { Test, TestingModule } from '@nestjs/testing';
import { Id, Money } from '@vending-machines/shared';
import { UnitOfWork } from '@vending-machines/shared/application';
import { CreateAtmHandler } from '../../../application/commands/create-atm.handler';
import { Atm } from '../../../domain/atm';
import { AtmFactory } from '../../../domain/atm.factory';
import { AtmRepository } from '../../../domain/atm.repository';

describe('CreateAtmHandler', () => {
  const atm = new Atm(Id.generate());
  const factory = { create: vi.fn<AtmFactory['create']>(() => atm) };
  const atmRepository = { save: vi.fn<AtmRepository['save']>() };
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
      ],
    }).compile();

    handler = module.get<CreateAtmHandler>(CreateAtmHandler);
  });

  describe('#execute', () => {
    it('should return the id of the new ATM', async () => {
      await expect(handler.execute()).resolves.toBe(atm.id);
    });

    it('should load money into ATM', async () => {
      const loadMoney = vi.spyOn(Atm.prototype, 'loadMoney');

      await handler.execute();

      expect(loadMoney).toHaveBeenCalledWith(new Money(100, 100, 100, 100, 100, 100));
    });

    it('should save ATM with repository', async () => {
      await handler.execute();

      expect(atmRepository.save).toHaveBeenCalledWith(atm);
    });

    it('should save ATM after loading its money, so that its events are saved with it', async () => {
      const loadMoney = vi.spyOn(Atm.prototype, 'loadMoney');

      await handler.execute();

      expect(loadMoney.mock.invocationCallOrder[0]).toBeLessThan(atmRepository.save.mock.invocationCallOrder[0]);
    });

    it('should save ATM in a transaction', async () => {
      let savedInTransaction = false;
      atmRepository.save.mockImplementationOnce(() => {
        savedInTransaction = inTransaction;
      });

      await handler.execute();

      expect(savedInTransaction).toBe(true);
    });

    it('should fail the command when the transaction fails', async () => {
      atmRepository.save.mockRejectedValueOnce(new Error('connection lost'));

      await expect(handler.execute()).rejects.toThrow('connection lost');
    });
  });
});
