import { NotFoundException } from '@nestjs/common';
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { UnitOfWork } from '@vending-machines/shared/application';
import { SnackMachineRepository } from '../../domain/snack-machine.repository';
import { BuySnackCommand } from './buy-snack.command';

@CommandHandler(BuySnackCommand)
export class BuySnackHandler implements ICommandHandler<BuySnackCommand, void> {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly snackMachineRepository: SnackMachineRepository,
  ) {}

  execute({ id, position }: BuySnackCommand) {
    return this.unitOfWork.run(async () => {
      const snackMachine = await this.snackMachineRepository.findOne(id, { lock: true });
      if (!snackMachine) {
        throw new NotFoundException(`Snack machine with id ${id.value} not found`);
      }

      snackMachine.buySnack(position);
      await this.snackMachineRepository.save(snackMachine);
    });
  }
}
