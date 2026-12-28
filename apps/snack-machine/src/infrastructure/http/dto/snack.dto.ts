import { ApiProperty } from '@nestjs/swagger';
import type { Snack } from '../../../domain/snack';

export class SnackDto {
  @ApiProperty({ type: String, format: 'uuid' })
  readonly id!: string;

  @ApiProperty({ type: String })
  readonly name!: string;

  constructor(snack: Snack) {
    this.id = snack.id.value;
    this.name = snack.name;
  }
}
