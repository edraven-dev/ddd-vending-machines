import { Id } from '@vending-machines/shared';
import { EJSON } from 'bson';
import { BalanceChangedEvent } from '../event-declarations';
import { AggregateType } from '../lib/aggregate-type';
import { toOutboxMessage, toOutboxRecord } from '../lib/outbox/outbox-message';

class PlainEvent {
  readonly eventType = 'atm.balance-changed';
}

describe('Outbox messages', () => {
  const occurredAt = new Date('2026-12-08T10:00:00.789Z');

  const anEvent = () =>
    new BalanceChangedEvent({
      aggregateId: Id.generate(),
      aggregateType: AggregateType.Atm,
      payload: { delta: '0.01' },
    });

  const parsedCopyOf = (event: BalanceChangedEvent): Record<string, unknown> => EJSON.parse(EJSON.stringify(event));

  const anEventMappedLater = (): BalanceChangedEvent => {
    vi.useFakeTimers({ now: occurredAt });
    const event = anEvent();
    vi.setSystemTime(new Date('2026-12-08T10:00:05.123Z'));
    return event;
  };

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('toOutboxRecord', () => {
    it("should keep the event's id, type and time, and the event itself as extended JSON", () => {
      const event = anEventMappedLater();

      expect(toOutboxRecord(event)).toStrictEqual({
        eventId: event.eventId,
        eventType: 'atm.balance-changed',
        occurredAt,
        content: EJSON.stringify(event),
      });
    });

    it('should write the schema version of the event right after its type, in a fixed order of fields', () => {
      const body: Record<string, unknown> = EJSON.parse(toOutboxRecord(anEvent()).content);

      expect(Object.keys(body)).toStrictEqual([
        'eventId',
        'eventType',
        'schemaVersion',
        'timestamp',
        'aggregateId',
        'aggregateType',
        'payload',
      ]);
      expect(body['schemaVersion']).toBe(1);
    });

    it.each([
      ['a plain object', {}, 'Object is not a domain event'],
      ['an event parsed back from extended JSON', parsedCopyOf(anEvent()), 'Object is not a domain event'],
      ['an instance of another class', new PlainEvent(), 'PlainEvent is not a domain event'],
    ])('should refuse %s, naming its class', (_case, value, message) => {
      expect(() => toOutboxRecord(value)).toThrow(message);
    });
  });

  describe('toOutboxMessage', () => {
    it('should route the event by its type as extended JSON, with its id, its type and the second it occurred in', () => {
      const event = anEventMappedLater();

      expect(toOutboxMessage(toOutboxRecord(event))).toStrictEqual({
        routingKey: 'event.atm.balance-changed',
        content: Buffer.from(EJSON.stringify(event)),
        properties: {
          messageId: event.eventId,
          type: 'atm.balance-changed',
          timestamp: Date.parse('2026-12-08T10:00:00Z') / 1_000,
        },
      });
    });
  });
});
