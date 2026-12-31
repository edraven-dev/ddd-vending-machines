import { Body, Controller, Get, HttpCode, HttpStatus, Param, Patch, Post } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBadRequestResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Id, idSchema, Money } from '@vending-machines/shared';
import { BuySnackCommand } from '../../application/commands/buy-snack.command';
import { InsertMoneyCommand } from '../../application/commands/insert-money.command';
import { LoadSnacksCommand } from '../../application/commands/load-snacks.command';
import { ReturnMoneyCommand } from '../../application/commands/return-money.command';
import { GetMoneyInMachineQuery } from '../../application/queries/get-money-in-machine.query';
import { GetSnackMachineQuery } from '../../application/queries/get-snack-machine.query';
import { type BuySnackDto, buySnackSchema } from './dto/buy-snack.dto';
import { type InsertMoneyDto, insertMoneySchema } from './dto/insert-money.dto';
import { type LoadSnacksDto, loadSnacksSchema } from './dto/load-snacks.dto';
import { MoneyInMachineDto } from './dto/money-in-machine.dto';
import { MoneyReturnedDto } from './dto/money-returned.dto';
import { SnackMachineDto } from './dto/snack-machine.dto';

@ApiTags('Snack Machine')
@Controller('snack-machine')
export class SnackMachineController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Get(':id')
  @ApiOperation({ summary: 'Get snack machine by id', description: 'Returns snack machine by id' })
  @ApiOkResponse({ type: SnackMachineDto })
  @ApiBadRequestResponse({ description: 'Invalid UUID provided' })
  @ApiNotFoundResponse({ description: 'Snack machine not found' })
  async getById(@Param('id', { schema: idSchema }) id: Id): Promise<SnackMachineDto> {
    return new SnackMachineDto(await this.queryBus.execute(new GetSnackMachineQuery(id)));
  }

  @Get(':id/money-in-machine')
  @ApiOperation({ summary: 'Get money in snack machine', description: 'Returns money in snack machine' })
  @ApiOkResponse({ type: MoneyInMachineDto })
  @ApiBadRequestResponse({ description: 'Invalid UUID provided' })
  @ApiNotFoundResponse({ description: 'Snack machine not found' })
  async getMoneyInMachine(@Param('id', { schema: idSchema }) id: Id): Promise<MoneyInMachineDto> {
    return new MoneyInMachineDto(await this.queryBus.execute(new GetMoneyInMachineQuery(id)));
  }

  @Post(':id/insert-money')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Insert money into snack machine', description: 'Inserts money into snack machine' })
  @ApiOkResponse({ type: SnackMachineDto })
  @ApiBadRequestResponse({ description: 'Validation errors' })
  @ApiNotFoundResponse({ description: 'Snack machine not found' })
  async insertMoney(
    @Body({ schema: insertMoneySchema }) requestDto: InsertMoneyDto,
    @Param('id', { schema: idSchema }) id: Id,
  ): Promise<SnackMachineDto> {
    await this.commandBus.execute(new InsertMoneyCommand(id, new Money(...requestDto.money)));
    return new SnackMachineDto(await this.queryBus.execute(new GetSnackMachineQuery(id)));
  }

  @Post(':id/buy-snack')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Buy snack from snack machine', description: 'Buys snack from snack machine' })
  @ApiOkResponse({ type: MoneyReturnedDto })
  @ApiBadRequestResponse({ description: 'Validation errors' })
  @ApiNotFoundResponse({ description: 'Snack machine not found' })
  async buySnack(
    @Body({ schema: buySnackSchema }) buySnackDto: BuySnackDto,
    @Param('id', { schema: idSchema }) id: Id,
  ): Promise<MoneyReturnedDto> {
    const change = await this.commandBus.execute(new BuySnackCommand(id, buySnackDto.position));
    return new MoneyReturnedDto(await this.queryBus.execute(new GetSnackMachineQuery(id)), change);
  }

  @Post(':id/return-money')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Return money from snack machine', description: 'Returns all money from snack machine' })
  @ApiOkResponse({ type: MoneyReturnedDto })
  @ApiBadRequestResponse({ description: 'Validation errors' })
  @ApiNotFoundResponse({ description: 'Snack machine not found' })
  async returnMoney(@Param('id', { schema: idSchema }) id: Id): Promise<MoneyReturnedDto> {
    const moneyReturned = await this.commandBus.execute(new ReturnMoneyCommand(id));
    return new MoneyReturnedDto(await this.queryBus.execute(new GetSnackMachineQuery(id)), moneyReturned);
  }

  @Patch(':id/load-snacks')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Load snacks into snack machine', description: 'Loads snacks into snack machine' })
  @ApiOkResponse({ type: SnackMachineDto })
  @ApiBadRequestResponse({ description: 'Validation errors' })
  @ApiNotFoundResponse({ description: 'Snack machine not found' })
  async loadSnacks(
    @Body({ schema: loadSnacksSchema }) requestDto: LoadSnacksDto,
    @Param('id', { schema: idSchema }) id: Id,
  ): Promise<SnackMachineDto> {
    await this.commandBus.execute(new LoadSnacksCommand(id, requestDto.position, requestDto.quantity));
    return new SnackMachineDto(await this.queryBus.execute(new GetSnackMachineQuery(id)));
  }
}
