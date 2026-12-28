import { ApiProperty } from '@nestjs/swagger';
import { MoneyDto } from '@vending-machines/shared/nest';
import type { MoneyInMachine } from '../../../application/queries/get-money-in-machine.query';

export class MoneyInMachineDto {
  @ApiProperty({ type: MoneyDto })
  readonly moneyInTransaction!: MoneyDto;

  @ApiProperty({ type: MoneyDto })
  readonly moneyInside!: MoneyDto;

  constructor({ moneyInTransaction, moneyInside }: MoneyInMachine) {
    this.moneyInTransaction = new MoneyDto(moneyInTransaction);
    this.moneyInside = new MoneyDto(moneyInside);
  }
}
