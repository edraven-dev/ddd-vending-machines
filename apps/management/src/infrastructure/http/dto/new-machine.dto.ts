import { ApiProperty } from '@nestjs/swagger';
import type { Id } from '@vending-machines/shared';

export class NewMachineDto {
  @ApiProperty({ type: String, format: 'uuid' })
  readonly id!: string;

  constructor(id: Id) {
    this.id = id.value;
  }
}
