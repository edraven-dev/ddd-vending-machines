import { z } from 'zod';
import { DomainEvent } from '../../lib/domain-event';
import { EventType } from '../../lib/event-type';

const payloadSchema = z.object({});

type AtmCreatedEventPayload = z.infer<typeof payloadSchema>;

export class AtmCreatedEvent extends DomainEvent<AtmCreatedEventPayload> {
  static override readonly eventType = EventType.AtmCreated;
  static override readonly schemaVersion = 1;
  static override readonly payloadSchema = payloadSchema;
}
