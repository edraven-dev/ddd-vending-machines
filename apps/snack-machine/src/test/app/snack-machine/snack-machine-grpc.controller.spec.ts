import { CommandBus } from '@nestjs/cqrs';
import { Test, TestingModule } from '@nestjs/testing';
import { Id } from '@vending-machines/shared';
import { CreateSnackMachineCommand } from '../../../app/snack-machine/commands/impl/create-snack-machine.command';
import { DeleteSnackMachineCommand } from '../../../app/snack-machine/commands/impl/delete-snack-machine.command';
import { SnackMachineGrpcController } from '../../../app/snack-machine/snack-machine-grpc.controller';
import { SnackMachineService } from '../../../app/snack-machine/snack-machine.service';

describe('SnackMachineGrpcController', () => {
  const service = { unloadMoney: vi.fn<SnackMachineService['unloadMoney']>() };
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
    it('should execute SnackMachineService.unloadMoney', async () => {
      const id = Id.generate();

      await controller.unloadMoney({ id });

      expect(service.unloadMoney).toHaveBeenCalledWith(id);
    });
  });

  describe('#createSnackMachine', () => {
    it('should execute CreateSnackMachineCommand', async () => {
      const id = Id.generate();

      await controller.createSnackMachine({ id });

      expect(commandBus.execute.mock.lastCall).toStrictEqual([new CreateSnackMachineCommand(id)]);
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
