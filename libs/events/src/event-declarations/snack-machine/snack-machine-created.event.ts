import { z } from 'zod';
import { DomainEvent } from '../../lib/domain-event';
import { EventType } from '../../lib/event-type';

const payloadSchema = z.object({});

type SnackMachineCreatedEventPayload = z.infer<typeof payloadSchema>;

export class SnackMachineCreatedEvent extends DomainEvent<SnackMachineCreatedEventPayload> {
  static override readonly eventType = EventType.SnackMachineCreated;
  static override readonly schemaVersion = 1;
  static override readonly payloadSchema = payloadSchema;
}
