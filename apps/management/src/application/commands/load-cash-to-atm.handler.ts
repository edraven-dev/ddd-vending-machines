import { CommandHandler, ICommandHandler } from '@nestjs/cqrs';
import type { Money } from '@vending-machines/shared';
import { CashMovesService } from '../cash-moves.service';
import { LoadCashToAtmCommand } from './load-cash-to-atm.command';

@CommandHandler(LoadCashToAtmCommand)
export class LoadCashToAtmHandler implements ICommandHandler<LoadCashToAtmCommand, Money | null> {
  constructor(private readonly cashMovesService: CashMovesService) {}

  async execute({ id, atmId }: LoadCashToAtmCommand) {
    const move = await this.cashMovesService.startLoadToAtm(id, atmId);
    return this.cashMovesService.runNow(move);
  }
}
