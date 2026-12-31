import { z } from 'zod';
import { DomainEvent } from '../../lib/domain-event';
import { EventType } from '../../lib/event-type';
import { uuidV7Schema } from '../../lib/payload-schemas';

const payloadSchema = z.object({ atmId: uuidV7Schema });

type AtmAddedEventPayload = z.infer<typeof payloadSchema>;

export class AtmAddedEvent extends DomainEvent<AtmAddedEventPayload> {
  static override readonly eventType = EventType.AtmAdded;
  static override readonly schemaVersion = 1;
  static override readonly payloadSchema = payloadSchema;
}
