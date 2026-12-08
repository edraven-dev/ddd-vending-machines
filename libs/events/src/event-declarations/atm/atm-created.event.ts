import { z } from 'zod';
import { DomainEvent } from '../../lib/domain-event';
import { EventType } from '../../lib/event-type';

const payloadSchema = z.object({});

export class AtmCreatedEvent extends DomainEvent<z.infer<typeof payloadSchema>> {
  static override readonly eventType = EventType.AtmCreated;
  static override readonly payloadSchema = payloadSchema;
}
