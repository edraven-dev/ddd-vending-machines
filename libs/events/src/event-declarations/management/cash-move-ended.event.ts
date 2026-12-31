import { z } from 'zod';
import { DomainEvent } from '../../lib/domain-event';
import { EventType } from '../../lib/event-type';
import { uuidV7Schema } from '../../lib/payload-schemas';

const payloadSchema = z.object({ cashMoveId: uuidV7Schema, machineId: uuidV7Schema });

type CashMoveEndedEventPayload = z.infer<typeof payloadSchema>;

export class CashMoveEndedEvent extends DomainEvent<CashMoveEndedEventPayload> {
  static override readonly eventType = EventType.CashMoveEnded;
  static override readonly schemaVersion = 1;
  static override readonly payloadSchema = payloadSchema;
}
