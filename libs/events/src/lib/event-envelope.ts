import { EJSON } from 'bson';
import { z } from 'zod';
import { AggregateType } from './aggregate-type';
import { EventType } from './event-type';
import { InvalidEventError } from './invalid-event.error';
import { schemaVersionSchema, uuidV7Schema } from './payload-schemas';

const eventEnvelopeSchema = z.object({
  eventId: uuidV7Schema,
  eventType: z.enum(EventType),
  schemaVersion: schemaVersionSchema.default(1),
  timestamp: z.date(),
  aggregateId: uuidV7Schema,
  aggregateType: z.enum(AggregateType),
  payload: z.record(z.string(), z.unknown()),
});

export type EventEnvelope = z.infer<typeof eventEnvelopeSchema>;

const decode = (content: Buffer): unknown => {
  try {
    return EJSON.parse(content.toString('utf-8'));
  } catch (error) {
    throw new InvalidEventError(
      `The message is not extended JSON: ${error instanceof Error ? error.message : 'unknown error'}`,
      {
        cause: error,
      },
    );
  }
};

export const parseEventEnvelope = (content: Buffer): EventEnvelope => {
  const result = eventEnvelopeSchema.safeParse(decode(content));
  if (!result.success) {
    throw new InvalidEventError(`The message is not an event: ${z.prettifyError(result.error)}`);
  }
  return result.data;
};
