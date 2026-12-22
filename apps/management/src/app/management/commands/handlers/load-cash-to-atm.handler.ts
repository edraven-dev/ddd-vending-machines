import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import { CashMovesService } from '../../cash-moves.service';
import { LoadCashToAtmCommand } from '../impl/load-cash-to-atm.command';

@CommandHandler(LoadCashToAtmCommand)
export class LoadCashToAtmHandler implements ICommandHandler<LoadCashToAtmCommand, void> {
  constructor(private readonly cashMovesService: CashMovesService) {}

  async execute({ id, atmId }: LoadCashToAtmCommand) {
    const move = await this.cashMovesService.startLoadToAtm(id, atmId);
    await this.cashMovesService.run(move);
  }
}
