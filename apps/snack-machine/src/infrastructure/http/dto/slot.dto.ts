import { ApiProperty } from '@nestjs/swagger';
import type { Slot } from '../../../domain/slot';
import { SnackPileDto } from './snack-pile.dto';

export class SlotDto {
  @ApiProperty({ type: String, format: 'uuid' })
  readonly id!: string;

  @ApiProperty({ type: Number, minimum: 1, maximum: 3 })
  readonly position!: number;

  @ApiProperty({ type: SnackPileDto })
  readonly snackPile!: SnackPileDto;

  constructor(slot: Slot) {
    this.id = slot.id.value;
    this.position = slot.position;
    this.snackPile = new SnackPileDto(slot.snackPile);
  }
}
