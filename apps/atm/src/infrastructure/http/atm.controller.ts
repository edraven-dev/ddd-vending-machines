import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiBadRequestResponse, ApiNotFoundResponse, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Id, idSchema } from '@vending-machines/shared';
import { TakeMoneyCommand } from '../../application/commands/take-money.command';
import { GetAtmQuery } from '../../application/queries/get-atm.query';
import { AtmDto } from './dto/atm.dto';
import { type TakeMoneyDto, takeMoneySchema } from './dto/take-money.dto';

@ApiTags('ATM')
@Controller('atm')
export class AtmController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Get(':id')
  @ApiOperation({ summary: 'Get ATM by id', description: 'Returns ATM by id' })
  @ApiOkResponse({ type: AtmDto })
  @ApiBadRequestResponse({ description: 'Invalid UUID provided' })
  @ApiNotFoundResponse({ description: 'ATM not found' })
  async getById(@Param('id', { schema: idSchema }) id: Id): Promise<AtmDto> {
    return new AtmDto(await this.queryBus.execute(new GetAtmQuery(id)));
  }

  @Post(':id/take-money')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Take money from ATM', description: 'Takes money from ATM' })
  @ApiOkResponse({ type: AtmDto })
  @ApiBadRequestResponse({ description: 'Validation errors' })
  @ApiNotFoundResponse({ description: 'ATM not found' })
  async takeMoney(
    @Body({ schema: takeMoneySchema }) requestDto: TakeMoneyDto,
    @Param('id', { schema: idSchema }) id: Id,
  ): Promise<AtmDto> {
    await this.commandBus.execute(new TakeMoneyCommand(id, requestDto.amount));
    return new AtmDto(await this.queryBus.execute(new GetAtmQuery(id)));
  }
}
