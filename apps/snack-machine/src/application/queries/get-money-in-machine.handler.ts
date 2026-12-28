import { NotFoundException } from '@nestjs/common';
import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { SnackMachineRepository } from '../../domain/snack-machine.repository';
import { MoneyInMachineDto } from '../../infrastructure/http/dto/money-in-machine.dto';
import { GetMoneyInMachineQuery } from './get-money-in-machine.query';

@QueryHandler(GetMoneyInMachineQuery)
export class GetMoneyInMachineHandler implements IQueryHandler<GetMoneyInMachineQuery, MoneyInMachineDto> {
  constructor(private readonly snackMachineRepository: SnackMachineRepository) {}

  async execute({ id }: GetMoneyInMachineQuery) {
    const snackMachine = await this.snackMachineRepository.findOne(id);

    if (!snackMachine) {
      throw new NotFoundException(`Snack machine with id ${id.value} not found`);
    }

    return new MoneyInMachineDto(snackMachine.moneyInTransaction, snackMachine.moneyInside.amount);
  }
}
