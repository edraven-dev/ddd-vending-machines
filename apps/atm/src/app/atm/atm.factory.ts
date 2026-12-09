import { Injectable } from '@nestjs/common';
import { AggregateType, AtmCreatedEvent } from '@vending-machines/events';
import type { Id } from '@vending-machines/shared';
import { Atm } from './atm';

@Injectable()
export class AtmFactory {
  create(id: Id): Atm {
    const atm = new Atm(id);
    atm.apply(new AtmCreatedEvent({ aggregateId: atm.id, aggregateType: AggregateType.Atm, payload: {} }));
    return atm;
  }
}
