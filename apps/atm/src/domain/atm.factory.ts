import { AggregateType, AtmCreatedEvent } from '@vending-machines/events';
import { Id, Money } from '@vending-machines/shared';
import { Atm } from './atm';

export class AtmFactory {
  create(): Atm {
    const atm = new Atm(Id.generate());
    atm.apply(new AtmCreatedEvent({ aggregateId: atm.id, aggregateType: AggregateType.Atm, payload: {} }));
    atm.loadMoney(new Money(100, 100, 100, 100, 100, 100));
    return atm;
  }
}
