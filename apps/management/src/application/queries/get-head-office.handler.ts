import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { EntityNotFoundException } from '@vending-machines/shared/application';
import { MoneyDto } from '@vending-machines/shared/nest';
import { HeadOfficeRepository } from '../../domain/head-office.repository';
import { HeadOfficeDto } from '../../infrastructure/http/dto/head-office.dto';
import { GetHeadOfficeQuery } from './get-head-office.query';

@QueryHandler(GetHeadOfficeQuery)
export class GetHeadOfficeHandler implements IQueryHandler<GetHeadOfficeQuery, HeadOfficeDto> {
  constructor(private readonly headOfficeRepository: HeadOfficeRepository) {}

  async execute({ id }: GetHeadOfficeQuery) {
    const headOffice = await this.headOfficeRepository.findOne(id);

    if (!headOffice) {
      throw new EntityNotFoundException(`Head office with id ${id.value} not found`);
    }

    return new HeadOfficeDto(
      headOffice.id.value,
      new MoneyDto(headOffice.balance),
      new MoneyDto(headOffice.cash.amount),
      headOffice.atmIds.map((atmId) => atmId.value),
      headOffice.snackMachineIds.map((snackMachineId) => snackMachineId.value),
      headOffice.expiresAt.toISOString(),
    );
  }
}
