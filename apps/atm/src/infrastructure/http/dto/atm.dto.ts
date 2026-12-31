import { ApiProperty } from '@nestjs/swagger';
import { MoneyDto } from '@vending-machines/shared/nest';
import type { Atm } from '../../../domain/atm';

export class AtmDto {
  @ApiProperty({ type: String, format: 'uuid' })
  readonly id!: string;

  @ApiProperty({ type: Number })
  readonly number!: number;

  @ApiProperty({ type: MoneyDto })
  readonly moneyInside!: MoneyDto;

  @ApiProperty({ type: MoneyDto })
  readonly moneyCharged!: MoneyDto;

  constructor(atm: Atm) {
    this.id = atm.id.value;
    this.number = atm.number;
    this.moneyInside = new MoneyDto(atm.moneyInside.amount);
    this.moneyCharged = new MoneyDto(atm.moneyCharged);
  }
}
