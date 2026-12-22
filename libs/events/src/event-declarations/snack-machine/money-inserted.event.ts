import { z } from 'zod';
import { DomainEvent } from '../../lib/domain-event';
import { EventType } from '../../lib/event-type';
import { coinsAndNotesSchema } from '../../lib/payload-schemas';

const payloadSchema = z.object({ insertedMoney: coinsAndNotesSchema });

type MoneyInsertedEventPayload = z.infer<typeof payloadSchema>;

export class MoneyInsertedEvent extends DomainEvent<MoneyInsertedEventPayload> {
  static override readonly eventType = EventType.MoneyInserted;
  static override readonly schemaVersion = 1;
  static override readonly payloadSchema = payloadSchema;
}
