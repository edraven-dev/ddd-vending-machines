import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { EntityNotFoundException } from '@vending-machines/shared/application';
import { SnackMachineRepository } from '../../domain/snack-machine.repository';
import { MoneyInMachineDto } from '../../infrastructure/http/dto/money-in-machine.dto';
import { GetMoneyInMachineQuery } from './get-money-in-machine.query';

@QueryHandler(GetMoneyInMachineQuery)
export class GetMoneyInMachineHandler implements IQueryHandler<GetMoneyInMachineQuery, MoneyInMachineDto> {
  constructor(private readonly snackMachineRepository: SnackMachineRepository) {}

  async execute({ id }: GetMoneyInMachineQuery) {
    const snackMachine = await this.snackMachineRepository.findOne(id);

    if (!snackMachine) {
      throw new EntityNotFoundException(`Snack machine with id ${id.value} not found`);
    }

    return new MoneyInMachineDto(snackMachine.moneyInTransaction, snackMachine.moneyInside.amount);
  }
}
