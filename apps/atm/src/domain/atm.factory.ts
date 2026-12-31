import { AggregateType, AtmCreatedEvent } from '@vending-machines/events';
import { Id } from '@vending-machines/shared';
import { Atm } from './atm';

export class AtmFactory {
  create(): Atm {
    const atm = new Atm(Id.generate());
    atm.apply(new AtmCreatedEvent({ aggregateId: atm.id, aggregateType: AggregateType.Atm, payload: {} }));
    return atm;
  }
}
