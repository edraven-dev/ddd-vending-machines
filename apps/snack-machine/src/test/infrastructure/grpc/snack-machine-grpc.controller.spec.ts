import { CommandBus } from '@nestjs/cqrs';
import { Test, TestingModule } from '@nestjs/testing';
import { Id, Money } from '@vending-machines/shared';
import { CreateSnackMachineCommand } from '../../../application/commands/create-snack-machine.command';
import { DeleteSnackMachineCommand } from '../../../application/commands/delete-snack-machine.command';
import { SnackMachineService } from '../../../application/snack-machine.service';
import { SnackMachineGrpcController } from '../../../infrastructure/grpc/snack-machine-grpc.controller';

describe('SnackMachineGrpcController', () => {
  const service = { unloadMoney: vi.fn<SnackMachineService['unloadMoney']>(async () => Money.None) };
  const commandBus = { execute: vi.fn<CommandBus['execute']>() };
  let controller: SnackMachineGrpcController;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      controllers: [SnackMachineGrpcController],
      providers: [
        { provide: CommandBus, useValue: commandBus },
        { provide: SnackMachineService, useValue: service },
      ],
    }).compile();

    controller = module.get<SnackMachineGrpcController>(SnackMachineGrpcController);
  });

  describe('#unloadMoney', () => {
    it('should execute SnackMachineService.unloadMoney with the id of the snack machine and of the operation', async () => {
      const id = Id.generate();
      const operationId = Id.generate();

      await controller.unloadMoney({ id, operationId });

      expect(service.unloadMoney.mock.calls).toStrictEqual([[id, operationId]]);
    });

    it('should return the money unloaded by SnackMachineService.unloadMoney', async () => {
      service.unloadMoney.mockResolvedValueOnce(new Money(1, 2, 3, 4, 5, 6));

      await expect(controller.unloadMoney({ id: Id.generate(), operationId: Id.generate() })).resolves.toEqual({
        money: [1, 2, 3, 4, 5, 6],
      });
    });
  });

  describe('#createSnackMachine', () => {
    it('should execute CreateSnackMachineCommand and return the id of the snack machine', async () => {
      const [operationId, snackMachineId] = [Id.generate(), Id.generate()];
      commandBus.execute.mockResolvedValueOnce(snackMachineId);

      await expect(controller.createSnackMachine({ operationId })).resolves.toStrictEqual({ id: snackMachineId.value });

      expect(commandBus.execute.mock.lastCall).toStrictEqual([new CreateSnackMachineCommand(operationId)]);
    });
  });

  describe('#deleteSnackMachine', () => {
    it('should execute DeleteSnackMachineCommand', async () => {
      const id = Id.generate();

      await controller.deleteSnackMachine({ id });

      expect(commandBus.execute.mock.lastCall).toStrictEqual([new DeleteSnackMachineCommand(id)]);
    });
  });
});
