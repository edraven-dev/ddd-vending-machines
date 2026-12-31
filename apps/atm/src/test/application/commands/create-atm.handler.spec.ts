import { Test, TestingModule } from '@nestjs/testing';
import { Id, Money } from '@vending-machines/shared';
import { UnitOfWork } from '@vending-machines/shared/application';
import { CreateAtmCommand } from '../../../application/commands/create-atm.command';
import { CreateAtmHandler } from '../../../application/commands/create-atm.handler';
import { Atm } from '../../../domain/atm';
import { AtmFactory } from '../../../domain/atm.factory';
import { AtmRepository } from '../../../domain/atm.repository';

describe('CreateAtmHandler', () => {
  const atm = new Atm(Id.generate());
  const factory = { create: vi.fn<AtmFactory['create']>(() => atm) };
  const atmRepository = { add: vi.fn<AtmRepository['add']>() };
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
    it('should create ATM entity', async () => {
      vi.spyOn(factory, 'create');
      const id = atm.id;

      await handler.execute(new CreateAtmCommand(id));

      expect(factory.create).toHaveBeenCalledWith(id);
    });

    it('should load money into ATM', async () => {
      const loadMoney = vi.spyOn(Atm.prototype, 'loadMoney');
      const id = atm.id;

      await handler.execute(new CreateAtmCommand(id));

      expect(loadMoney).toHaveBeenCalledWith(new Money(100, 100, 100, 100, 100, 100));
    });

    it('should add ATM to repository', async () => {
      const id = atm.id;

      await handler.execute(new CreateAtmCommand(id));

      expect(atmRepository.add).toHaveBeenCalledWith(atm);
    });

    it('should add ATM after loading its money, so that its events are saved with it', async () => {
      const loadMoney = vi.spyOn(Atm.prototype, 'loadMoney');

      await handler.execute(new CreateAtmCommand(atm.id));

      expect(loadMoney.mock.invocationCallOrder[0]).toBeLessThan(atmRepository.add.mock.invocationCallOrder[0]);
    });

    it('should add ATM in a transaction', async () => {
      const inTransactionAt: boolean[] = [];
      atmRepository.add.mockImplementationOnce(async () => {
        inTransactionAt.push(inTransaction);
      });

      await handler.execute(new CreateAtmCommand(atm.id));

      expect(inTransactionAt).toEqual([true]);
      expect(transactional).toHaveBeenCalledOnce();
    });

    it('should fail the command when the transaction fails', async () => {
      atmRepository.add.mockRejectedValueOnce(new Error('connection lost'));

      await expect(handler.execute(new CreateAtmCommand(atm.id))).rejects.toThrow('connection lost');
    });
  });
});
