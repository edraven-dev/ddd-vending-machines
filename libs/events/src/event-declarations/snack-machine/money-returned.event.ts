import { z } from 'zod';
import { DomainEvent } from '../../lib/domain-event';
import { EventType } from '../../lib/event-type';
import { coinsAndNotesSchema } from '../../lib/payload-schemas';

const payloadSchema = z.object({ returnedMoney: coinsAndNotesSchema });

type MoneyReturnedEventPayload = z.infer<typeof payloadSchema>;

export class MoneyReturnedEvent extends DomainEvent<MoneyReturnedEventPayload> {
  static override readonly eventType = EventType.MoneyReturned;
  static override readonly schemaVersion = 1;
  static override readonly payloadSchema = payloadSchema;
}
