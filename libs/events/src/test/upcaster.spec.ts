import { randomUUIDv7 } from 'node:crypto';
import { AggregateType } from '../lib/aggregate-type';
import type { EventEnvelope } from '../lib/event-envelope';
import { EventType } from '../lib/event-type';
import { InvalidEventError } from '../lib/invalid-event.error';
import { type Upcaster, upcastPayload } from '../lib/upcaster';

describe('upcastPayload', () => {
  const upcastTo = (version: number) =>
    vi.fn<Upcaster>(({ versions }) => ({ versions: `${String(versions)}, ${version}` }));

  const upcasters = { 1: upcastTo(2), 2: upcastTo(3) };

  const anEnvelope = (schemaVersion: number): EventEnvelope => ({
    eventId: randomUUIDv7(),
    eventType: EventType.AtmCreated,
    schemaVersion,
    timestamp: new Date(),
    aggregateId: randomUUIDv7(),
    aggregateType: AggregateType.Atm,
    payload: { versions: String(schemaVersion) },
  });

  it.each([
    { schemaVersion: 1, versions: '1, 2, 3' },
    { schemaVersion: 2, versions: '2, 3' },
    { schemaVersion: 3, versions: '3' },
  ])(
    'should take a version $schemaVersion payload through versions $versions to an event class at version 3',
    ({ schemaVersion, versions }) => {
      expect(upcastPayload(anEnvelope(schemaVersion), { schemaVersion: 3, upcasters })).toStrictEqual({ versions });
    },
  );

  it('should refuse a version newer than the event class, without running an upcaster', () => {
    expect(() => upcastPayload(anEnvelope(2), { schemaVersion: 1, upcasters })).toThrow(
      new InvalidEventError('atm.created has schema version 2, expected 1'),
    );
    expect(upcasters[1]).not.toHaveBeenCalled();
    expect(upcasters[2]).not.toHaveBeenCalled();
  });

  it.each([
    { name: 'no upcasters', upcasters: undefined, missing: 1 },
    { name: 'no upcaster for the first step', upcasters: { 2: upcasters[2] }, missing: 1 },
    { name: 'no upcaster for the last step', upcasters: { 1: upcasters[1] }, missing: 2 },
  ])('should refuse an older version when the event class has $name', ({ upcasters: declared, missing }) => {
    expect(() => upcastPayload(anEnvelope(1), { schemaVersion: 3, upcasters: declared })).toThrow(
      new InvalidEventError(`atm.created has no upcaster for schema version ${missing}`),
    );
  });

  it('should refuse a payload that an upcaster cannot read, and name its reason', () => {
    const reason = new TypeError('versions is not iterable');
    upcasters[2].mockImplementationOnce(() => {
      throw reason;
    });

    expect(() => upcastPayload(anEnvelope(1), { schemaVersion: 3, upcasters })).toThrow(
      new InvalidEventError('atm.created cannot be upcast from schema version 2: versions is not iterable', {
        cause: reason,
      }),
    );
  });
});
