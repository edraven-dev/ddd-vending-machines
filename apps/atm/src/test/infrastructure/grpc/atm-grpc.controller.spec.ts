import { CommandBus } from '@nestjs/cqrs';
import { Test, TestingModule } from '@nestjs/testing';
import { Id, Money } from '@vending-machines/shared';
import { AtmService } from '../../../application/atm.service';
import { CreateAtmCommand } from '../../../application/commands/create-atm.command';
import { DeleteAtmCommand } from '../../../application/commands/delete-atm.command';
import { AtmGrpcController } from '../../../infrastructure/grpc/atm-grpc.controller';
import type { LoadMoneyDto } from '../../../infrastructure/grpc/dto/load-money.dto';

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
    it('should execute CreateAtmCommand and return the id of the ATM', async () => {
      const [operationId, atmId] = [Id.generate(), Id.generate()];
      commandBus.execute.mockResolvedValueOnce(atmId);

      await expect(controller.createAtm({ operationId })).resolves.toStrictEqual({ id: atmId.value });

      expect(commandBus.execute.mock.lastCall).toStrictEqual([new CreateAtmCommand(operationId)]);
    });
  });

  describe('#deleteAtm', () => {
    it('should execute DeleteAtmCommand', async () => {
      await controller.deleteAtm({ id });

      expect(commandBus.execute.mock.lastCall).toStrictEqual([new DeleteAtmCommand(id)]);
    });
  });
});
