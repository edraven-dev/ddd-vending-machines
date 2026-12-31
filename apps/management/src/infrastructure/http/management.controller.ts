import { Controller, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Id, idSchema } from '@vending-machines/shared';
import { AddAtmCommand } from '../../application/commands/add-atm.command';
import { AddSnackMachineCommand } from '../../application/commands/add-snack-machine.command';
import { CreateHeadOfficeCommand } from '../../application/commands/create-head-office.command';
import { LoadCashToAtmCommand } from '../../application/commands/load-cash-to-atm.command';
import { UnloadCashFromSnackMachineCommand } from '../../application/commands/unload-cash-from-snack-machine.command';
import { GetHeadOfficeQuery } from '../../application/queries/get-head-office.query';
import { HeadOfficeDto } from './dto/head-office.dto';
import { NewMachineDto } from './dto/new-machine.dto';

@ApiTags('Management')
@Controller('management')
export class ManagementController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Get(':id')
  @ApiOperation({ summary: 'Get head office by id', description: 'Returns head office by id' })
  @ApiOkResponse({ type: HeadOfficeDto })
  @ApiNotFoundResponse()
  async getById(@Param('id', { schema: idSchema }) id: Id): Promise<HeadOfficeDto> {
    return new HeadOfficeDto(await this.queryBus.execute(new GetHeadOfficeQuery(id)));
  }

  @Post()
  @ApiOperation({
    summary: 'Create head office',
    description: 'Creates a head office with its own ATM and snack machine',
  })
  @ApiCreatedResponse({ type: HeadOfficeDto })
  async create(): Promise<HeadOfficeDto> {
    const command = new CreateHeadOfficeCommand(Id.generate(), Id.generate(), Id.generate());
    return new HeadOfficeDto(await this.commandBus.execute(command));
  }

  @Post(':id/add-atm')
  @ApiOperation({ summary: 'Add ATM', description: 'Adds an ATM to the head office, which can have up to 10' })
  @ApiCreatedResponse({ type: NewMachineDto })
  @ApiBadRequestResponse({ description: 'Invalid UUID provided, head office expired or limit of 10 ATMs reached' })
  @ApiNotFoundResponse({ description: 'Head office not found' })
  async addAtm(@Param('id', { schema: idSchema }) id: Id): Promise<NewMachineDto> {
    return new NewMachineDto(await this.commandBus.execute(new AddAtmCommand(id)));
  }

  @Post(':id/add-snack-machine')
  @ApiOperation({
    summary: 'Add snack machine',
    description: 'Adds a snack machine to the head office, which can have up to 10',
  })
  @ApiCreatedResponse({ type: NewMachineDto })
  @ApiBadRequestResponse({
    description: 'Invalid UUID provided, head office expired or limit of 10 snack machines reached',
  })
  @ApiNotFoundResponse({ description: 'Head office not found' })
  async addSnackMachine(@Param('id', { schema: idSchema }) id: Id): Promise<NewMachineDto> {
    return new NewMachineDto(await this.commandBus.execute(new AddSnackMachineCommand(id)));
  }

  @Post(':id/load-cash-to-atm/:atmId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Load cash to ATM', description: 'Loads cash to ATM' })
  @ApiOkResponse({ type: HeadOfficeDto })
  @ApiBadRequestResponse({ description: 'Invalid UUID provided' })
  @ApiNotFoundResponse({ description: 'Head office or ATM not found' })
  async loadCashToAtm(
    @Param('id', { schema: idSchema }) id: Id,
    @Param('atmId', { schema: idSchema }) atmId: Id,
  ): Promise<HeadOfficeDto> {
    await this.commandBus.execute(new LoadCashToAtmCommand(id, atmId));
    return new HeadOfficeDto(await this.queryBus.execute(new GetHeadOfficeQuery(id)));
  }

  @Post(':id/unload-cash-from-snack-machine/:snackMachineId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Unload cash from snack machine', description: 'Unloads cash from snack machine' })
  @ApiOkResponse({ type: HeadOfficeDto })
  @ApiBadRequestResponse({ description: 'Invalid UUID provided' })
  @ApiNotFoundResponse({ description: 'Head office or snack machine not found' })
  async unloadCashFromSnackMachine(
    @Param('id', { schema: idSchema }) id: Id,
    @Param('snackMachineId', { schema: idSchema }) snackMachineId: Id,
  ): Promise<HeadOfficeDto> {
    await this.commandBus.execute(new UnloadCashFromSnackMachineCommand(id, snackMachineId));
    return new HeadOfficeDto(await this.queryBus.execute(new GetHeadOfficeQuery(id)));
  }
}
