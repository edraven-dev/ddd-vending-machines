import { Query } from '@nestjs/cqrs';
import type { Id } from '@vending-machines/shared';
import type { CashMove } from '../../domain/cash-move';
import type { HeadOffice } from '../../domain/head-office';

export interface GetHeadOfficeResult {
  headOffice: HeadOffice;
  cashMoves: CashMove[];
}

export class GetHeadOfficeQuery extends Query<GetHeadOfficeResult> {
  constructor(public readonly id: Id) {
    super();
  }
}
