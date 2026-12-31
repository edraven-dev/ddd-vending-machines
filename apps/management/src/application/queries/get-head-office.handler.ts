import { IQueryHandler, QueryHandler } from '@nestjs/cqrs';
import { found } from '@vending-machines/shared/application';
import { CashMoveRepository } from '../../domain/cash-move.repository';
import { HeadOfficeRepository } from '../../domain/head-office.repository';
import { type GetHeadOfficeResult, GetHeadOfficeQuery } from './get-head-office.query';

@QueryHandler(GetHeadOfficeQuery)
export class GetHeadOfficeHandler implements IQueryHandler<GetHeadOfficeQuery, GetHeadOfficeResult> {
  constructor(
    private readonly headOfficeRepository: HeadOfficeRepository,
    private readonly cashMoveRepository: CashMoveRepository,
  ) {}

  async execute({ id }: GetHeadOfficeQuery) {
    const headOffice = await this.headOfficeRepository.findOne(id);
    return {
      // An expired one counts as gone, even before the hourly job deletes it
      headOffice: found(headOffice?.hasExpired ? null : headOffice, 'Head office', id),
      cashMoves: await this.cashMoveRepository.findByHeadOffice(id),
    };
  }
}
