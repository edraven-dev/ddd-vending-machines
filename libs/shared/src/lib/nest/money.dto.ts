import { ApiProperty } from '@nestjs/swagger';
import Currency from 'currency.js';

export class MoneyDto {
  @ApiProperty({ type: String, default: '$1.00' })
  readonly amount!: string;

  constructor(amount: Currency) {
    this.amount = amount.intValue < 100 ? `¢${amount.cents()}` : amount.format({ symbol: '$' });
  }
}
