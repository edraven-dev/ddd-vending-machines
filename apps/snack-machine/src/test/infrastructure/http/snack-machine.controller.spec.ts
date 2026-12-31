import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { Test, TestingModule } from '@nestjs/testing';
import { CoinsAndNotes, Id, Money } from '@vending-machines/shared';
import Currency from 'currency.js';
import { BuySnackCommand } from '../../../application/commands/buy-snack.command';
import { InsertMoneyCommand } from '../../../application/commands/insert-money.command';
import { LoadSnacksCommand } from '../../../application/commands/load-snacks.command';
import { ReturnMoneyCommand } from '../../../application/commands/return-money.command';
import { GetMoneyInMachineQuery, type MoneyInMachine } from '../../../application/queries/get-money-in-machine.query';
import { GetSnackMachineQuery } from '../../../application/queries/get-snack-machine.query';
import { SnackMachine } from '../../../domain/snack-machine';
import { SnackMachineController } from '../../../infrastructure/http/snack-machine.controller';

describe('SnackMachineController', () => {
  const commandBus = { execute: vi.fn<CommandBus['execute']>() };
  const queryBus = {
    execute: vi.fn<() => Promise<SnackMachine | MoneyInMachine>>(async () => new SnackMachine(Id.generate())),
  };
  let controller: SnackMachineController;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [SnackMachineController],
      providers: [
        { provide: CommandBus, useValue: commandBus },
        { provide: QueryBus, useValue: queryBus },
      ],
    }).compile();

    controller = module.get<SnackMachineController>(SnackMachineController);
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  describe('#getById', () => {
    it('should execute GetSnackMachineQuery', async () => {
      const id = Id.generate();

      await controller.getById(id);

      expect(queryBus.execute).toHaveBeenCalledWith(new GetSnackMachineQuery(id));
    });
  });

  describe('#insertMoney', () => {
    it('should execute InsertMoneyCommand with proper data', async () => {
      const id = Id.generate();
      const money: CoinsAndNotes = [1, 0, 0, 0, 0, 0];

      await controller.insertMoney({ money }, id);

      expect(commandBus.execute).toHaveBeenCalledWith(new InsertMoneyCommand(id, new Money(...money)));
      expect(queryBus.execute).not.toHaveBeenCalled();
    });
  });

  describe('#buySnack', () => {
    it('should execute BuySnackCommand and return the change', async () => {
      const id = Id.generate();
      commandBus.execute.mockResolvedValueOnce(Money.Quarter);

      await expect(controller.buySnack({ position: 1 }, id)).resolves.toEqual({ moneyReturned: { amount: '¢25' } });

      expect(commandBus.execute).toHaveBeenCalledWith(new BuySnackCommand(id, 1));
      expect(queryBus.execute).not.toHaveBeenCalled();
    });
  });

  describe('#returnMoney', () => {
    it('should execute ReturnMoneyCommand and return the money that comes out', async () => {
      const id = Id.generate();
      commandBus.execute.mockResolvedValueOnce(Money.Quarter);

      await expect(controller.returnMoney(id)).resolves.toEqual({ moneyReturned: { amount: '¢25' } });

      expect(commandBus.execute).toHaveBeenCalledWith(new ReturnMoneyCommand(id));
      expect(queryBus.execute).not.toHaveBeenCalled();
    });
  });

  describe('#getMoneyInMachine', () => {
    it('should execute GetMoneyInMachineQuery', async () => {
      const id = Id.generate();
      queryBus.execute.mockResolvedValueOnce({ moneyInTransaction: new Currency(0), moneyInside: new Currency(0) });

      await controller.getMoneyInMachine(id);

      expect(queryBus.execute).toHaveBeenCalledWith(new GetMoneyInMachineQuery(id));
    });
  });

  describe('#loadSnacks', () => {
    it('should execute LoadSnacksCommand', async () => {
      const id = Id.generate();
      const position = 1;
      const quantity = 10;

      await controller.loadSnacks({ position, quantity }, id);

      expect(commandBus.execute).toHaveBeenCalledWith(new LoadSnacksCommand(id, position, quantity));
      expect(queryBus.execute).not.toHaveBeenCalled();
    });
  });
});
