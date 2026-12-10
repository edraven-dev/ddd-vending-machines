import { NotFoundException } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { SnackMachineRepository } from '../../snack-machine.repository.interface';
import { LoadSnacksCommand } from '../impl/load-snacks.command';

@CommandHandler(LoadSnacksCommand)
export class LoadSnacksHandler implements ICommandHandler<LoadSnacksCommand, void> {
  constructor(private readonly snackMachineRepository: SnackMachineRepository) {}

  async execute({ id, position, quantity }: LoadSnacksCommand) {
    const snackMachine = await this.snackMachineRepository.findOne(id);
    if (!snackMachine) {
      throw new NotFoundException(`Snack machine with id ${id.value} not found`);
    }

    const snackPile = snackMachine.getSnackPile(position);
    snackMachine.loadSnacks(position, snackPile.addQuantity(quantity));
    await this.snackMachineRepository.save(snackMachine);
  }
}
