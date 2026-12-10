import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Id } from '@vending-machines/shared';
import Currency from 'currency.js';
import type { Atm } from '../../../../../app/atm/atm';
import { AtmRepository } from '../../../../../app/atm/atm.repository.interface';
import { TakeMoneyHandler } from '../../../../../app/atm/commands/handlers/take-money.handler';
import { TakeMoneyCommand } from '../../../../../app/atm/commands/impl/take-money.command';

describe('TakeMoneyHandler', () => {
  const atm = { id: Id.generate(), takeMoney: vi.fn<Atm['takeMoney']>() };
  const atmRepository = {
    findOne: vi.fn<(id: Id) => Promise<typeof atm | undefined>>(async () => atm),
    save: vi.fn<AtmRepository['save']>(),
  };
  let handler: TakeMoneyHandler;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [TakeMoneyHandler, { provide: AtmRepository, useValue: atmRepository }],
    }).compile();

    handler = module.get<TakeMoneyHandler>(TakeMoneyHandler);
  });

  describe('#execute', () => {
    it('should call atmRepository.findOne with correct id', async () => {
      const spy = vi.spyOn(atmRepository, 'findOne');
      const id = atm.id;
      const amount = new Currency(1);

      await handler.execute(new TakeMoneyCommand(id, amount));

      expect(spy).toHaveBeenCalledWith(id);
    });

    it('should throw NotFoundException if Atm not found', async () => {
      atmRepository.findOne.mockResolvedValueOnce(undefined);
      const id = atm.id;
      const amount = new Currency(1);

      await expect(handler.execute(new TakeMoneyCommand(id, amount))).rejects.toThrow(NotFoundException);
    });

    it('should call atm.takeMoney', async () => {
      const id = atm.id;
      const amount = new Currency(1);

      await handler.execute(new TakeMoneyCommand(id, amount));

      expect(atm.takeMoney).toHaveBeenCalled();
    });

    it('should call atmRepository.save with proper data', async () => {
      const id = atm.id;
      const amount = new Currency(1);

      await handler.execute(new TakeMoneyCommand(id, amount));

      expect(atmRepository.save).toHaveBeenCalledWith(atm);
    });

    it('should save the atm after taking the money, so that its event is saved with it', async () => {
      const id = atm.id;
      const amount = new Currency(1);

      await handler.execute(new TakeMoneyCommand(id, amount));

      expect(atm.takeMoney.mock.invocationCallOrder[0]).toBeLessThan(atmRepository.save.mock.invocationCallOrder[0]);
    });
  });
});
