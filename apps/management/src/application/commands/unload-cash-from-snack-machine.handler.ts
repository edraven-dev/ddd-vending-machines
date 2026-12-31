import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import type { Money } from '@vending-machines/shared';
import { CashMovesService } from '../cash-moves.service';
import { UnloadCashFromSnackMachineCommand } from './unload-cash-from-snack-machine.command';

@CommandHandler(UnloadCashFromSnackMachineCommand)
export class UnloadCashFromSnackMachineHandler implements ICommandHandler<
  UnloadCashFromSnackMachineCommand,
  Money | null
> {
  constructor(private readonly cashMovesService: CashMovesService) {}

  async execute({ id, snackMachineId }: UnloadCashFromSnackMachineCommand) {
    const move = await this.cashMovesService.startUnloadFromSnackMachine(id, snackMachineId);
    return this.cashMovesService.runNow(move);
  }
}
