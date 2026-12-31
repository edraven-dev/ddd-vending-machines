import { Id } from '@vending-machines/shared';
import { z } from 'zod';
import * as eventDeclarations from '../event-declarations';
import { MoneyTakenEvent } from '../event-declarations';
import { AggregateType } from '../lib/aggregate-type';
import { DomainEvent } from '../lib/domain-event';
import { EventType } from '../lib/event-type';

describe('DomainEvent', () => {
  const anEvent = (aggregateId = Id.generate()) =>
    new MoneyTakenEvent({
      aggregateId,
      aggregateType: AggregateType.Atm,
      payload: { takenMoney: [0, 0, 0, 1, 0, 0], fee: '0.01' },
    });

  const versionedEventClass = (version: number) =>
    class VersionedEvent extends DomainEvent<Record<string, never>> {
      static override readonly eventType = EventType.AtmCreated;
      static override readonly schemaVersion = version;
      static override readonly payloadSchema = z.object({});
    };

  const anEventOf = (eventClass: ReturnType<typeof versionedEventClass>) =>
    new eventClass({ aggregateId: Id.generate(), aggregateType: AggregateType.Atm, payload: {} });

  it("should carry an aggregate's Id as its UUID string", () => {
    const aggregateId = Id.generate();

    expect(anEvent(aggregateId).aggregateId).toBe(aggregateId.value);
  });

  it('should get a unique version 7 event id', () => {
    const first = anEvent();
    const second = anEvent();

    expect(first.eventId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(first.eventId).not.toBe(second.eventId);
  });

  it('should carry the event type of its class and a timestamp', () => {
    const event = anEvent();

    expect(event.eventType).toBe(EventType.MoneyTaken);
    expect(event.timestamp).toBeInstanceOf(Date);
  });

  it('should carry the schema version of its class', () => {
    expect(anEventOf(versionedEventClass(2)).schemaVersion).toBe(2);
    expect(anEvent().schemaVersion).toBe(1);
  });

  it('should give every event declaration its own event type', () => {
    const eventTypes = Object.values(eventDeclarations).map((eventClass) => eventClass.eventType);

    expect(new Set(eventTypes)).toStrictEqual(new Set(Object.values(EventType)));
    expect(eventTypes).toHaveLength(Object.values(EventType).length);
  });

  it('should give every event declaration a schema version of its own, an integer of at least 1', () => {
    const eventClasses = Object.values(eventDeclarations);

    expect(
      eventClasses.filter((eventClass) => !Object.hasOwn(eventClass, 'schemaVersion')).map(({ name }) => name),
    ).toStrictEqual([]);
    expect(
      eventClasses
        .filter(({ schemaVersion }) => !Number.isInteger(schemaVersion) || schemaVersion < 1)
        .map(({ name }) => name),
    ).toStrictEqual([]);
  });

  it('should refuse a payload that the schema of its class rejects', () => {
    expect(
      () =>
        new MoneyTakenEvent({
          aggregateId: Id.generate(),
          aggregateType: AggregateType.Atm,
          payload: { takenMoney: [0, 0, 0, 1, 0, 0], fee: 'lots' },
        }),
    ).toThrow('MoneyTakenEvent has an invalid payload');
  });

  it('should refuse an event class that declares no event type, schema version or payload schema', () => {
    class IncompleteEvent extends DomainEvent<Record<string, never>> {}

    expect(
      () => new IncompleteEvent({ aggregateId: Id.generate(), aggregateType: AggregateType.Atm, payload: {} }),
    ).toThrow('IncompleteEvent must declare a static eventType, schemaVersion and payloadSchema');
  });

  it('should refuse an event class that declares no schema version', () => {
    class UnversionedEvent extends DomainEvent<Record<string, never>> {
      static override readonly eventType = EventType.AtmCreated;
      static override readonly payloadSchema = z.object({});
    }

    expect(
      () => new UnversionedEvent({ aggregateId: Id.generate(), aggregateType: AggregateType.Atm, payload: {} }),
    ).toThrow('UnversionedEvent must declare a static eventType, schemaVersion and payloadSchema');
  });

  it.each([0, -1, 1.5, 2 ** 31])('should refuse an event class with the schema version %s', (version) => {
    const eventClass = versionedEventClass(version);

    expect(() => anEventOf(eventClass)).toThrow('VersionedEvent has an invalid schemaVersion');
  });
});
