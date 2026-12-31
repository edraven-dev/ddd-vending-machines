import { ApiProperty } from '@nestjs/swagger';
import type { Money } from '@vending-machines/shared';
import { MoneyDto } from '@vending-machines/shared/nest';

export class CashMovedDto {
  @ApiProperty({ type: MoneyDto, nullable: true, description: 'null if the cash is still on its way' })
  readonly cashMoved!: MoneyDto | null;

  constructor(cashMoved: Money | null) {
    this.cashMoved = cashMoved && new MoneyDto(cashMoved.amount);
  }
}
