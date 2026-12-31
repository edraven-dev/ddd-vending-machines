import { ApiProperty } from '@nestjs/swagger';
import type { NewMachine } from '../../../domain/head-office';

export class NewMachineDto {
  @ApiProperty({ type: String, format: 'uuid' })
  readonly id!: string;

  @ApiProperty({ type: Number })
  readonly number!: number;

  constructor({ id, number }: NewMachine) {
    this.id = id.value;
    this.number = number;
  }
}
