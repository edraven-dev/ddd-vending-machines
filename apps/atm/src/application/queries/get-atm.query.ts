import { Query } from '@nestjs/cqrs';
import type { Id } from '@vending-machines/shared';
import type { Atm } from '../../domain/atm';

export class GetAtmQuery extends Query<Atm> {
  constructor(public readonly id: Id) {
    super();
  }
}
