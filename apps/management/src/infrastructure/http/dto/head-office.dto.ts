import { ApiProperty } from '@nestjs/swagger';
import { MoneyDto } from '@vending-machines/shared/nest';
import { type HeadOffice, MAX_MACHINES } from '../../../domain/head-office';

export class HeadOfficeDto {
  @ApiProperty({ type: String, format: 'uuid' })
  readonly id!: string;

  @ApiProperty({ type: MoneyDto })
  readonly balance!: MoneyDto;

  @ApiProperty({ type: MoneyDto })
  readonly cash!: MoneyDto;

  @ApiProperty({ type: String, format: 'uuid', isArray: true })
  readonly atmIds!: string[];

  @ApiProperty({ type: String, format: 'uuid', isArray: true })
  readonly snackMachineIds!: string[];

  @ApiProperty({ type: Number, description: 'How many ATMs and how many snack machines it can have' })
  readonly maxMachines!: number;

  @ApiProperty({ type: String, format: 'date-time' })
  readonly expiresAt!: string;

  constructor(headOffice: HeadOffice) {
    this.id = headOffice.id.value;
    this.balance = new MoneyDto(headOffice.balance);
    this.cash = new MoneyDto(headOffice.cash.amount);
    this.atmIds = headOffice.atmIds.map((atmId) => atmId.value);
    this.snackMachineIds = headOffice.snackMachineIds.map((snackMachineId) => snackMachineId.value);
    this.maxMachines = MAX_MACHINES;
    this.expiresAt = headOffice.expiresAt.toISOString();
  }
}
