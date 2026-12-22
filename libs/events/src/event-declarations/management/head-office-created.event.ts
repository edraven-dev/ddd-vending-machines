import { z } from 'zod';
import { DomainEvent } from '../../lib/domain-event';
import { EventType } from '../../lib/event-type';

const payloadSchema = z.object({});

type HeadOfficeCreatedEventPayload = z.infer<typeof payloadSchema>;

export class HeadOfficeCreatedEvent extends DomainEvent<HeadOfficeCreatedEventPayload> {
  static override readonly eventType = EventType.HeadOfficeCreated;
  static override readonly schemaVersion = 1;
  static override readonly payloadSchema = payloadSchema;
}
