import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { CashMovesService } from '../../cash-moves.service';
import { UnloadCashFromSnackMachineCommand } from '../impl/unload-cash-from-snack-machine.command';

@CommandHandler(UnloadCashFromSnackMachineCommand)
export class UnloadCashFromSnackMachineHandler implements ICommandHandler<UnloadCashFromSnackMachineCommand, void> {
  constructor(private readonly cashMovesService: CashMovesService) {}

  async execute({ id, snackMachineId }: UnloadCashFromSnackMachineCommand) {
    const move = await this.cashMovesService.startUnloadFromSnackMachine(id, snackMachineId);
    await this.cashMovesService.run(move);
  }
}
