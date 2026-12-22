import { messageOf } from './amqp/amqp.util';
import type { EventEnvelope } from './event-envelope';
import { InvalidEventError } from './invalid-event.error';

export type Upcaster = (payload: Record<string, unknown>) => Record<string, unknown>;

export type Upcasters = Readonly<Partial<Record<number, Upcaster>>>;

interface VersionedEventClass {
  readonly schemaVersion: number;
  readonly upcasters?: Upcasters;
}

export const upcastPayload = (
  { eventType, schemaVersion, payload }: EventEnvelope,
  eventClass: VersionedEventClass,
): Record<string, unknown> => {
  if (schemaVersion > eventClass.schemaVersion) {
    throw new InvalidEventError(
      `${eventType} has schema version ${schemaVersion}, expected ${eventClass.schemaVersion}`,
    );
  }

  let current = payload;
  for (let version = schemaVersion; version < eventClass.schemaVersion; version += 1) {
    const upcast = eventClass.upcasters?.[version];
    if (!upcast) {
      throw new InvalidEventError(`${eventType} has no upcaster for schema version ${version}`);
    }
    try {
      current = upcast(current);
    } catch (error) {
      throw new InvalidEventError(`${eventType} cannot be upcast from schema version ${version}: ${messageOf(error)}`, {
        cause: error,
      });
    }
  }
  return current;
};
