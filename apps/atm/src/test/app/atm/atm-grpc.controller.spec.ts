import { CommandBus } from '@nestjs/cqrs';
import { Test, TestingModule } from '@nestjs/testing';
import { Id, Money } from '@vending-machines/shared';
import { AtmGrpcController } from '../../../app/atm/atm-grpc.controller';
import { AtmService } from '../../../app/atm/atm.service';
import { CreateAtmCommand } from '../../../app/atm/commands/impl/create-atm.command';
import { DeleteAtmCommand } from '../../../app/atm/commands/impl/delete-atm.command';
import type { LoadMoneyDto } from '../../../app/atm/dto/load-money.dto';

describe('AtmGrpcController', () => {
  const id = Id.generate();
  const commandBus = { execute: vi.fn<CommandBus['execute']>() };
  const service = { loadMoney: vi.fn<AtmService['loadMoney']>() };
  let controller: AtmGrpcController;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AtmGrpcController],
      providers: [
        { provide: CommandBus, useValue: commandBus },
        { provide: AtmService, useValue: service },
      ],
    }).compile();

    controller = module.get<AtmGrpcController>(AtmGrpcController);
  });

  describe('#loadMoney', () => {
    it('should execute AtmService.loadMoney with the operation id', async () => {
      const operationId = Id.generate();
      const dto: LoadMoneyDto = { id, money: [1, 1, 1, 1, 1, 1], operationId };

      await controller.loadMoney(dto);

      expect(service.loadMoney).toHaveBeenCalledExactlyOnceWith(id, new Money(...dto.money), operationId);
    });
  });

  describe('#createAtm', () => {
    it('should execute CreateAtmCommand', async () => {
      await controller.createAtm({ id });

      expect(commandBus.execute.mock.lastCall).toStrictEqual([new CreateAtmCommand(id)]);
    });
  });

  describe('#deleteAtm', () => {
    it('should execute DeleteAtmCommand', async () => {
      await controller.deleteAtm({ id });

      expect(commandBus.execute.mock.lastCall).toStrictEqual([new DeleteAtmCommand(id)]);
    });
  });
});
