import { ApiProperty } from '@nestjs/swagger';
import type { SnackPile } from '../../../domain/snack-pile';
import { SnackDto } from './snack.dto';

export class SnackPileDto {
  @ApiProperty({ type: SnackDto })
  readonly snack!: SnackDto;

  @ApiProperty({ type: Number, default: 10, minimum: 0 })
  readonly quantity!: number;

  @ApiProperty({ type: String, default: '1.00' })
  readonly price!: string;

  constructor(snackPile: SnackPile) {
    this.snack = new SnackDto(snackPile.snack);
    this.quantity = snackPile.quantity;
    this.price = snackPile.price.format();
  }
}
