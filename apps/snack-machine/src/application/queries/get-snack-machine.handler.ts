import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { EntityNotFoundException } from '@vending-machines/shared/application';
import type { SnackMachine } from '../../domain/snack-machine';
import { SnackMachineRepository } from '../../domain/snack-machine.repository';
import { GetSnackMachineQuery } from './get-snack-machine.query';

@QueryHandler(GetSnackMachineQuery)
export class GetSnackMachineHandler implements IQueryHandler<GetSnackMachineQuery, SnackMachine> {
  constructor(private readonly snackMachineRepository: SnackMachineRepository) {}

  async execute({ id }: GetSnackMachineQuery) {
    const snackMachine = await this.snackMachineRepository.findOne(id);

    if (!snackMachine) {
      throw new EntityNotFoundException(`Snack machine with id ${id.value} not found`);
    }

    return snackMachine;
  }
}
