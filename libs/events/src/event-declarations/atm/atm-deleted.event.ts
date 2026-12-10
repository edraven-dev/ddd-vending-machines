import { z } from 'zod';
import { DomainEvent } from '../../lib/domain-event';
import { EventType } from '../../lib/event-type';

const payloadSchema = z.object({});

type AtmDeletedEventPayload = z.infer<typeof payloadSchema>;

export class AtmDeletedEvent extends DomainEvent<AtmDeletedEventPayload> {
  static override readonly eventType = EventType.AtmDeleted;
  static override readonly schemaVersion = 1;
  static override readonly payloadSchema = payloadSchema;
}
