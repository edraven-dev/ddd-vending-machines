import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { Test, TestingModule } from '@nestjs/testing';
import { Id } from '@vending-machines/shared';
import Currency from 'currency.js';
import { AtmController } from '../../../app/atm/atm.controller';
import { TakeMoneyCommand } from '../../../app/atm/commands/impl/take-money.command';
import { GetAtmQuery } from '../../../app/atm/queries/impl/get-atm.query';

describe('AtmController', () => {
  const id = Id.generate();
  const commandBus = { execute: vi.fn<CommandBus['execute']>() };
  const queryBus = { execute: vi.fn<QueryBus['execute']>() };
  let controller: AtmController;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AtmController],
      providers: [
        { provide: CommandBus, useValue: commandBus },
        { provide: QueryBus, useValue: queryBus },
      ],
    }).compile();

    controller = module.get<AtmController>(AtmController);
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  describe('#getById', () => {
    it('should execute GetAtmQuery', async () => {
      await controller.getById(id);

      expect(queryBus.execute).toHaveBeenCalledWith(new GetAtmQuery(id));
    });
  });

  describe('#takeMoney', () => {
    it('should execute ReturnMoneyCommand', async () => {
      await controller.takeMoney({ amount: new Currency(1) }, id);

      expect(commandBus.execute).toHaveBeenCalledWith(new TakeMoneyCommand(id, new Currency(1)));
    });

    it('should execute GetAtmQuery', async () => {
      await controller.takeMoney({ amount: new Currency(1) }, id);

      expect(queryBus.execute).toHaveBeenCalledWith(new GetAtmQuery(id));
    });
  });
});
