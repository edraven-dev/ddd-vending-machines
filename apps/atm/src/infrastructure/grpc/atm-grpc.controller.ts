import { Controller } from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import { GrpcMethod, Payload } from '@nestjs/microservices';
import type { CreateAtmResponse } from '@vending-machines/proto';
import { Money } from '@vending-machines/shared';
import { AtmService } from '../../application/atm.service';
import { CreateAtmCommand } from '../../application/commands/create-atm.command';
import { DeleteAtmCommand } from '../../application/commands/delete-atm.command';
import { type CreateAtmDto, createAtmSchema } from './dto/create-atm.dto';
import { type DeleteAtmDto, deleteAtmSchema } from './dto/delete-atm.dto';
import { type LoadMoneyDto, loadMoneySchema } from './dto/load-money.dto';

@Controller()
export class AtmGrpcController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly atmService: AtmService,
  ) {}

  @GrpcMethod('AtmProtoService', 'LoadMoney')
  loadMoney(@Payload({ schema: loadMoneySchema }) requestDto: LoadMoneyDto): Promise<void> {
    return this.atmService.loadMoney(requestDto.id, new Money(...requestDto.money), requestDto.operationId);
  }

  @GrpcMethod('AtmProtoService', 'CreateAtm')
  async createAtm(@Payload({ schema: createAtmSchema }) { operationId }: CreateAtmDto): Promise<CreateAtmResponse> {
    const { value: id } = await this.commandBus.execute(new CreateAtmCommand(operationId));
    return { id };
  }

  @GrpcMethod('AtmProtoService', 'DeleteAtm')
  deleteAtm(@Payload({ schema: deleteAtmSchema }) { id }: DeleteAtmDto): Promise<void> {
    return this.commandBus.execute(new DeleteAtmCommand(id));
  }
}
