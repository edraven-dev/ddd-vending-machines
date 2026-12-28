import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { EntityNotFoundException } from '@vending-machines/shared/application';
import { SnackMachineRepository } from '../../domain/snack-machine.repository';
import { GetMoneyInMachineQuery, type MoneyInMachine } from './get-money-in-machine.query';

@QueryHandler(GetMoneyInMachineQuery)
export class GetMoneyInMachineHandler implements IQueryHandler<GetMoneyInMachineQuery, MoneyInMachine> {
  constructor(private readonly snackMachineRepository: SnackMachineRepository) {}

  async execute({ id }: GetMoneyInMachineQuery) {
    const snackMachine = await this.snackMachineRepository.findOne(id);

    if (!snackMachine) {
      throw new EntityNotFoundException(`Snack machine with id ${id.value} not found`);
    }

    return { moneyInTransaction: snackMachine.moneyInTransaction, moneyInside: snackMachine.moneyInside.amount };
  }
}
