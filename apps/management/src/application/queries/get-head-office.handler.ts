import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { found } from '@vending-machines/shared/application';
import type { HeadOffice } from '../../domain/head-office';
import { HeadOfficeRepository } from '../../domain/head-office.repository';
import { GetHeadOfficeQuery } from './get-head-office.query';

@QueryHandler(GetHeadOfficeQuery)
export class GetHeadOfficeHandler implements IQueryHandler<GetHeadOfficeQuery, HeadOffice> {
  constructor(private readonly headOfficeRepository: HeadOfficeRepository) {}

  async execute({ id }: GetHeadOfficeQuery) {
    const headOffice = await this.headOfficeRepository.findOne(id);
    // An expired one counts as gone, even before the hourly job deletes it
    return found(headOffice?.hasExpired ? null : headOffice, 'Head office', id);
  }
}
