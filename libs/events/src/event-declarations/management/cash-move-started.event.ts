import { z } from 'zod';
import { DomainEvent } from '../../lib/domain-event';
import { EventType } from '../../lib/event-type';
import { uuidV7Schema } from '../../lib/payload-schemas';

const payloadSchema = z.object({ cashMoveId: uuidV7Schema, machineId: uuidV7Schema });

type CashMoveStartedEventPayload = z.infer<typeof payloadSchema>;

export class CashMoveStartedEvent extends DomainEvent<CashMoveStartedEventPayload> {
  static override readonly eventType = EventType.CashMoveStarted;
  static override readonly schemaVersion = 1;
  static override readonly payloadSchema = payloadSchema;
}
