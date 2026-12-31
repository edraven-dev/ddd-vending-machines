import { ApiProperty } from '@nestjs/swagger';
import type { Money } from '@vending-machines/shared';
import { MoneyDto } from '@vending-machines/shared/nest';

export class MoneyReturnedDto {
  @ApiProperty({ type: MoneyDto })
  readonly moneyReturned!: MoneyDto;

  constructor(moneyReturned: Money) {
    this.moneyReturned = new MoneyDto(moneyReturned.amount);
  }
}
