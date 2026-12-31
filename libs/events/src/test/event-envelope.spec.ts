import { EJSON } from 'bson';
import { randomUUID, randomUUIDv7 } from 'node:crypto';
import { AggregateType } from '../lib/aggregate-type';
import { parseEventEnvelope } from '../lib/event-envelope';
import { EventType } from '../lib/event-type';
import { InvalidEventError } from '../lib/invalid-event.error';

describe('parseEventEnvelope', () => {
  const anEnvelope = (overrides: Record<string, unknown> = {}) => ({
    eventId: randomUUIDv7(),
    eventType: EventType.MoneyTaken,
    schemaVersion: 1,
    timestamp: new Date('2026-12-08T10:00:00.789Z'),
    aggregateId: randomUUIDv7(),
    aggregateType: AggregateType.Atm,
    payload: { takenMoney: [0, 0, 0, 1, 0, 0], fee: '0.01' },
    ...overrides,
  });

  const withoutSchemaVersion = (envelope: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(envelope).filter(([key]) => key !== 'schemaVersion'));

  const encode = (value: unknown) => Buffer.from(EJSON.stringify(value));

  it('should read an event written as relaxed extended JSON', () => {
    const envelope = anEnvelope();

    expect(parseEventEnvelope(encode(envelope))).toStrictEqual(envelope);
  });

  it('should read the numeric date written by the previous serializer', () => {
    const legacy = Buffer.from(JSON.stringify({ ...anEnvelope(), timestamp: { $date: 1794574962551 } }));

    expect(parseEventEnvelope(legacy).timestamp).toStrictEqual(new Date(1794574962551));
  });

  it('should read an event written without a schema version as version 1', () => {
    const envelope = anEnvelope();

    expect(parseEventEnvelope(encode(withoutSchemaVersion(envelope)))).toStrictEqual(envelope);
  });

  it('should read the schema version of an event', () => {
    const envelope = anEnvelope({ schemaVersion: 2 });

    expect(parseEventEnvelope(encode(envelope))).toStrictEqual(envelope);
  });

  it('should drop fields it does not know', () => {
    const envelope = anEnvelope();

    expect(parseEventEnvelope(encode({ ...envelope, retries: 3 }))).toStrictEqual(envelope);
  });

  it.each([
    ['text that is not JSON', Buffer.from('not json')],
    ['JSON that is not an object', Buffer.from('[1, 2]')],
    ['an event without an id', encode(anEnvelope({ eventId: null }))],
    ['an id in upper case', encode(anEnvelope({ eventId: randomUUIDv7().toUpperCase() }))],
    ['an id that is not a version 7 UUID', encode(anEnvelope({ aggregateId: randomUUID() }))],
    ['an unknown event type', encode(anEnvelope({ eventType: 'atm.exploded' }))],
    ['a schema version of 0', encode(anEnvelope({ schemaVersion: 0 }))],
    ['a negative schema version', encode(anEnvelope({ schemaVersion: -1 }))],
    ['a fractional schema version', encode(anEnvelope({ schemaVersion: 1.5 }))],
    ['a schema version written as text', encode(anEnvelope({ schemaVersion: '1' }))],
    ['a null schema version', encode(anEnvelope({ schemaVersion: null }))],
    ['a schema version beyond 32 bits', encode(anEnvelope({ schemaVersion: 2 ** 31 }))],
    ['an unknown aggregate type', encode(anEnvelope({ aggregateType: 'Toaster' }))],
    ['a timestamp that is not a date', encode(anEnvelope({ timestamp: '2026-12-08T10:00:00Z' }))],
    ['an invalid date', Buffer.from(JSON.stringify({ ...anEnvelope(), timestamp: { $date: 'yesterday' } }))],
    ['a payload that is a list', encode(anEnvelope({ payload: ['0.01'] }))],
    ['no payload', encode(anEnvelope({ payload: null }))],
  ])('should refuse %s', (_case, content) => {
    expect(() => parseEventEnvelope(content)).toThrow(InvalidEventError);
  });
});
