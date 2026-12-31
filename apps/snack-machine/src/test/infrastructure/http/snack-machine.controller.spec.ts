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
import { MoneyReturnedDto } from '../../../infrastructure/http/dto/money-returned.dto';
import { SnackMachineController } from '../../../infrastructure/http/snack-machine.controller';

describe('SnackMachineController', () => {
  const commandBus = { execute: vi.fn<CommandBus['execute']>() };
  const queryBus = {
    execute: vi.fn<() => Promise<SnackMachine | MoneyInMachine>>(async () => new SnackMachine(Id.generate(), 1)),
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
    });

    it('should execute GetSnackMachineQuery', async () => {
      const id = Id.generate();
      const money: CoinsAndNotes = [1, 0, 0, 0, 0, 0];

      await controller.insertMoney({ money }, id);

      expect(queryBus.execute).toHaveBeenCalledWith(new GetSnackMachineQuery(id));
    });
  });

  describe('#buySnack', () => {
    beforeEach(() => {
      commandBus.execute.mockResolvedValueOnce(Money.Quarter);
    });

    it('should execute BuySnackCommand', async () => {
      const id = Id.generate();

      await controller.buySnack({ position: 1 }, id);

      expect(commandBus.execute).toHaveBeenCalledWith(new BuySnackCommand(id, 1));
    });

    it('should execute GetSnackMachineQuery', async () => {
      const id = Id.generate();

      await controller.buySnack({ position: 1 }, id);

      expect(queryBus.execute).toHaveBeenCalledWith(new GetSnackMachineQuery(id));
    });

    it('should return the snack machine and the change', async () => {
      const snackMachine = new SnackMachine(Id.generate(), 1);
      queryBus.execute.mockResolvedValueOnce(snackMachine);

      await expect(controller.buySnack({ position: 1 }, snackMachine.id)).resolves.toStrictEqual(
        new MoneyReturnedDto(snackMachine, Money.Quarter),
      );
    });
  });

  describe('#returnMoney', () => {
    beforeEach(() => {
      commandBus.execute.mockResolvedValueOnce(Money.Quarter);
    });

    it('should execute ReturnMoneyCommand', async () => {
      const id = Id.generate();

      await controller.returnMoney(id);

      expect(commandBus.execute).toHaveBeenCalledWith(new ReturnMoneyCommand(id));
    });

    it('should execute GetSnackMachineQuery', async () => {
      const id = Id.generate();

      await controller.returnMoney(id);

      expect(queryBus.execute).toHaveBeenCalledWith(new GetSnackMachineQuery(id));
    });

    it('should return the snack machine and the money that comes out', async () => {
      const snackMachine = new SnackMachine(Id.generate(), 1);
      queryBus.execute.mockResolvedValueOnce(snackMachine);

      await expect(controller.returnMoney(snackMachine.id)).resolves.toStrictEqual(
        new MoneyReturnedDto(snackMachine, Money.Quarter),
      );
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
    });

    it('should execute GetSnackMachineQuery', async () => {
      const id = Id.generate();
      const position = 1;
      const quantity = 10;

      await controller.loadSnacks({ position, quantity }, id);

      expect(queryBus.execute).toHaveBeenCalledWith(new GetSnackMachineQuery(id));
    });
  });
});
