import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { EntityNotFoundException } from '@vending-machines/shared/application';
import { MoneyDto } from '@vending-machines/shared/nest';
import { SnackMachineRepository } from '../../domain/snack-machine.repository';
import { SlotDto } from '../../infrastructure/http/dto/slot.dto';
import { SnackMachineDto } from '../../infrastructure/http/dto/snack-machine.dto';
import { SnackPileDto } from '../../infrastructure/http/dto/snack-pile.dto';
import { SnackDto } from '../../infrastructure/http/dto/snack.dto';
import { GetSnackMachineQuery } from './get-snack-machine.query';

@QueryHandler(GetSnackMachineQuery)
export class GetSnackMachineHandler implements IQueryHandler<GetSnackMachineQuery, SnackMachineDto> {
  constructor(private readonly snackMachineRepository: SnackMachineRepository) {}

  async execute({ id }: GetSnackMachineQuery) {
    const snackMachine = await this.snackMachineRepository.findOne(id);

    if (!snackMachine) {
      throw new EntityNotFoundException(`Snack machine with id ${id.value} not found`);
    }

    return new SnackMachineDto(
      snackMachine.id.value,
      new MoneyDto(snackMachine.moneyInside.amount),
      new MoneyDto(snackMachine.moneyInTransaction),
      snackMachine.slots.map(
        (slot) =>
          new SlotDto(
            slot.id.value,
            slot.position,
            new SnackPileDto(
              new SnackDto(slot.snackPile.snack.id.value, slot.snackPile.snack.name),
              slot.snackPile.quantity,
              slot.snackPile.price.format(),
            ),
          ),
      ),
    );
  }
}
