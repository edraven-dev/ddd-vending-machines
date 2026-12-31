import { z } from 'zod';
import { MoneyLoadedEvent, MoneyTakenEvent } from '../event-declarations';
import { AggregateType } from '../lib/aggregate-type';
import { OnDomainEvent, subscriptionOf } from '../lib/application/on-domain-event.decorator';
import { EventType } from '../lib/event-type';

class LookalikeEvent {
  static readonly eventType = EventType.AtmCreated;
  static readonly schemaVersion = 1;
  static readonly payloadSchema = z.object({});
  readonly eventId = '';
  readonly eventType = EventType.AtmCreated;
  readonly schemaVersion = 1;
  readonly timestamp = new Date();
  readonly aggregateId = '';
  readonly aggregateType = AggregateType.Atm;
  readonly payload = {};
}

class DerivedEvent extends MoneyTakenEvent {}

class UnversionedEvent extends MoneyTakenEvent {
  static override readonly eventType = EventType.MoneyTaken;
  static override readonly payloadSchema = MoneyTakenEvent.payloadSchema;
}

describe('OnDomainEvent', () => {
  it('should record the events and the subscription of a handler', () => {
    @OnDomainEvent([MoneyTakenEvent, MoneyLoadedEvent], 'audit-log')
    class AuditHandler {
      handle(): void {
        return undefined;
      }
    }

    expect(subscriptionOf(AuditHandler)).toStrictEqual({
      events: [MoneyTakenEvent, MoneyLoadedEvent],
      subscription: 'audit-log',
    });
  });

  it('should accept a single event class', () => {
    @OnDomainEvent(MoneyTakenEvent, 'projection')
    class ProjectionHandler {
      handle(): void {
        return undefined;
      }
    }

    expect(subscriptionOf(ProjectionHandler)).toStrictEqual({
      events: [MoneyTakenEvent],
      subscription: 'projection',
    });
  });

  it.each(['Audit', 'audit.log', 'audit_log', '-audit', 'audit-', 'audit--log', ''])(
    'should refuse the subscription %j',
    (subscription) => {
      expect(() => OnDomainEvent(MoneyTakenEvent, subscription)(class Handler {})).toThrow(
        `Handler needs a kebab-case subscription, got ${JSON.stringify(subscription)}`,
      );
    },
  );

  it('should refuse a handler of no event', () => {
    expect(() => OnDomainEvent([], 'audit')(class Handler {})).toThrow('Handler must handle at least one event');
  });

  it('should refuse an event listed twice', () => {
    expect(() => OnDomainEvent([MoneyTakenEvent, MoneyTakenEvent], 'audit')(class Handler {})).toThrow(
      'Handler lists an event more than once',
    );
  });

  it('should refuse an event class that declares no event type of its own', () => {
    expect(() => OnDomainEvent(DerivedEvent, 'audit')(class Handler {})).toThrow(
      'Handler handles DerivedEvent, which declares no eventType, schemaVersion or payloadSchema of its own',
    );
  });

  it('should refuse an event class that inherits its schema version', () => {
    expect(() => OnDomainEvent(UnversionedEvent, 'audit')(class Handler {})).toThrow(
      'Handler handles UnversionedEvent, which declares no eventType, schemaVersion or payloadSchema of its own',
    );
  });

  it('should refuse a class that is not a domain event', () => {
    expect(() => OnDomainEvent(LookalikeEvent, 'audit')(class Handler {})).toThrow(
      'Handler handles LookalikeEvent, which is not a domain event',
    );
  });
});
