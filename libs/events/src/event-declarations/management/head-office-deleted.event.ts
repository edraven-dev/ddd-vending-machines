import { z } from 'zod';
import { DomainEvent } from '../../lib/domain-event';
import { EventType } from '../../lib/event-type';

const payloadSchema = z.object({});

type HeadOfficeDeletedEventPayload = z.infer<typeof payloadSchema>;

export class HeadOfficeDeletedEvent extends DomainEvent<HeadOfficeDeletedEventPayload> {
  static override readonly eventType = EventType.HeadOfficeDeleted;
  static override readonly schemaVersion = 1;
  static override readonly payloadSchema = payloadSchema;
}
