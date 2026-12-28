import { Query } from '@nestjs/cqrs';
import type { Id } from '@vending-machines/shared';
import type { HeadOffice } from '../../domain/head-office';

export class GetHeadOfficeQuery extends Query<HeadOffice> {
  constructor(public readonly id: Id) {
    super();
  }
}
