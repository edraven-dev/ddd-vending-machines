import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import type { Money } from '@vending-machines/shared';
import { found, UnitOfWork } from '@vending-machines/shared/application';
import { SnackMachineRepository } from '../../domain/snack-machine.repository';
import { BuySnackCommand } from './buy-snack.command';

@CommandHandler(BuySnackCommand)
export class BuySnackHandler implements ICommandHandler<BuySnackCommand, Money> {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly snackMachineRepository: SnackMachineRepository,
  ) {}

  execute({ id, position }: BuySnackCommand) {
    return this.unitOfWork.run(async () => {
      const snackMachine = found(await this.snackMachineRepository.findOne(id, { lock: true }), 'Snack machine', id);
      const change = snackMachine.buySnack(position);
      await this.snackMachineRepository.save(snackMachine);
      return change;
    });
  }
}
