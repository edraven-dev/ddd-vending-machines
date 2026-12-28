import { Controller } from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import { GrpcMethod, Payload } from '@nestjs/microservices';
import type { UnloadMoneyDto } from '@vending-machines/shared/nest';
import { CreateSnackMachineCommand } from './commands/impl/create-snack-machine.command';
import { DeleteSnackMachineCommand } from './commands/impl/delete-snack-machine.command';
import { type CreateSnackMachineDto, createSnackMachineSchema } from './dto/create-snack-machine.dto';
import { type DeleteSnackMachineDto, deleteSnackMachineSchema } from './dto/delete-snack-machine.dto';
import { type UnloadMoneyRequestDto, unloadMoneyRequestSchema } from './dto/unload-money-request.dto';
import { SnackMachineService } from './snack-machine.service';

@Controller()
export class SnackMachineGrpcController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly snackMachineService: SnackMachineService,
  ) {}

  @GrpcMethod('SnackMachineProtoService', 'UnloadMoney')
  unloadMoney(
    @Payload({ schema: unloadMoneyRequestSchema }) { id, operationId }: UnloadMoneyRequestDto,
  ): Promise<UnloadMoneyDto> {
    return this.snackMachineService.unloadMoney(id, operationId);
  }

  @GrpcMethod('SnackMachineProtoService', 'CreateSnackMachine')
  createSnackMachine(@Payload({ schema: createSnackMachineSchema }) { id }: CreateSnackMachineDto): Promise<void> {
    return this.commandBus.execute(new CreateSnackMachineCommand(id));
  }

  @GrpcMethod('SnackMachineProtoService', 'DeleteSnackMachine')
  deleteSnackMachine(@Payload({ schema: deleteSnackMachineSchema }) { id }: DeleteSnackMachineDto): Promise<void> {
    return this.commandBus.execute(new DeleteSnackMachineCommand(id));
  }
}
