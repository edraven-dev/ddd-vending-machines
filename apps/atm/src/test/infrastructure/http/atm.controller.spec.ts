import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { Test, TestingModule } from '@nestjs/testing';
import { Id } from '@vending-machines/shared';
import Currency from 'currency.js';
import { TakeMoneyCommand } from '../../../application/commands/take-money.command';
import { GetAtmQuery } from '../../../application/queries/get-atm.query';
import { Atm } from '../../../domain/atm';
import { AtmController } from '../../../infrastructure/http/atm.controller';

describe('AtmController', () => {
  const id = Id.generate();
  const commandBus = { execute: vi.fn<CommandBus['execute']>() };
  const queryBus = { execute: vi.fn<() => Promise<Atm>>(async () => new Atm(id, 1)) };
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
