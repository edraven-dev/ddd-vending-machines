import { Controller } from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import { GrpcMethod, Payload } from '@nestjs/microservices';
import type { CreateSnackMachineResponse } from '@vending-machines/proto';
import type { UnloadMoneyDto } from '@vending-machines/shared/nest';
import { CreateSnackMachineCommand } from '../../application/commands/create-snack-machine.command';
import { DeleteSnackMachineCommand } from '../../application/commands/delete-snack-machine.command';
import { SnackMachineService } from '../../application/snack-machine.service';
import { type CreateSnackMachineDto, createSnackMachineSchema } from './dto/create-snack-machine.dto';
import { type DeleteSnackMachineDto, deleteSnackMachineSchema } from './dto/delete-snack-machine.dto';
import { type UnloadMoneyRequestDto, unloadMoneyRequestSchema } from './dto/unload-money-request.dto';

@Controller()
export class SnackMachineGrpcController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly snackMachineService: SnackMachineService,
  ) {}

  @GrpcMethod('SnackMachineProtoService', 'UnloadMoney')
  async unloadMoney(
    @Payload({ schema: unloadMoneyRequestSchema }) { id, operationId }: UnloadMoneyRequestDto,
  ): Promise<UnloadMoneyDto> {
    const money = await this.snackMachineService.unloadMoney(id, operationId);
    return { money: money.toCoinsAndNotes() };
  }

  @GrpcMethod('SnackMachineProtoService', 'CreateSnackMachine')
  async createSnackMachine(
    @Payload({ schema: createSnackMachineSchema }) { operationId }: CreateSnackMachineDto,
  ): Promise<CreateSnackMachineResponse> {
    const { value: id } = await this.commandBus.execute(new CreateSnackMachineCommand(operationId));
    return { id };
  }

  @GrpcMethod('SnackMachineProtoService', 'DeleteSnackMachine')
  deleteSnackMachine(@Payload({ schema: deleteSnackMachineSchema }) { id }: DeleteSnackMachineDto): Promise<void> {
    return this.commandBus.execute(new DeleteSnackMachineCommand(id));
  }
}
