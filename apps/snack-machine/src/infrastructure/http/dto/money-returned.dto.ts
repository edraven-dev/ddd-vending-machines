import { ApiProperty } from '@nestjs/swagger';
import type { Money } from '@vending-machines/shared';
import { MoneyDto } from '@vending-machines/shared/nest';
import type { SnackMachine } from '../../../domain/snack-machine';
import { SnackMachineDto } from './snack-machine.dto';

export class MoneyReturnedDto extends SnackMachineDto {
  @ApiProperty({ type: MoneyDto })
  readonly moneyReturned!: MoneyDto;

  constructor(snackMachine: SnackMachine, moneyReturned: Money) {
    super(snackMachine);
    this.moneyReturned = new MoneyDto(moneyReturned.amount);
  }
}
