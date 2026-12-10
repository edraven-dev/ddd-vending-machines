import { z } from 'zod';
import { DomainEvent } from '../../lib/domain-event';
import { EventType } from '../../lib/event-type';

const payloadSchema = z.object({});

type SnackMachineDeletedEventPayload = z.infer<typeof payloadSchema>;

export class SnackMachineDeletedEvent extends DomainEvent<SnackMachineDeletedEventPayload> {
  static override readonly eventType = EventType.SnackMachineDeleted;
  static override readonly schemaVersion = 1;
  static override readonly payloadSchema = payloadSchema;
}
