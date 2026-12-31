import { z } from 'zod';
import { DomainEvent } from '../../lib/domain-event';
import { EventType } from '../../lib/event-type';
import { uuidV7Schema } from '../../lib/payload-schemas';

const payloadSchema = z.object({ snackMachineId: uuidV7Schema });

type SnackMachineAddedEventPayload = z.infer<typeof payloadSchema>;

export class SnackMachineAddedEvent extends DomainEvent<SnackMachineAddedEventPayload> {
  static override readonly eventType = EventType.SnackMachineAdded;
  static override readonly schemaVersion = 1;
  static override readonly payloadSchema = payloadSchema;
}
