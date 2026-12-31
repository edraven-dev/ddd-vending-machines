import { AggregateType, AtmCreatedEvent } from '@vending-machines/events';
import type { Id } from '@vending-machines/shared';
import { Atm } from './atm';

export class AtmFactory {
  create(id: Id, number: number): Atm {
    const atm = new Atm(id, number);
    atm.apply(new AtmCreatedEvent({ aggregateId: atm.id, aggregateType: AggregateType.Atm, payload: {} }));
    return atm;
  }
}
