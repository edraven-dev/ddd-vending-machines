import { ApiProperty } from '@nestjs/swagger';
import { MoneyDto } from '@vending-machines/shared/nest';
import type { SnackMachine } from '../../../domain/snack-machine';
import { SlotDto } from './slot.dto';

export class SnackMachineDto {
  @ApiProperty({ type: String, format: 'uuid' })
  readonly id!: string;

  @ApiProperty({ type: Number })
  readonly number!: number;

  @ApiProperty({ type: MoneyDto })
  readonly moneyInside!: MoneyDto;

  @ApiProperty({ type: MoneyDto })
  readonly moneyInTransaction!: MoneyDto;

  @ApiProperty({ type: SlotDto, isArray: true })
  readonly slots!: SlotDto[];

  constructor(snackMachine: SnackMachine) {
    this.id = snackMachine.id.value;
    this.number = snackMachine.number;
    this.moneyInside = new MoneyDto(snackMachine.moneyInside.amount);
    this.moneyInTransaction = new MoneyDto(snackMachine.moneyInTransaction);
    this.slots = snackMachine.slots.map((slot) => new SlotDto(slot));
  }
}
