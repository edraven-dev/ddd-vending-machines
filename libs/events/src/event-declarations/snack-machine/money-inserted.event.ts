import { z } from 'zod';
import { DomainEvent } from '../../lib/domain-event';
import { EventType } from '../../lib/event-type';
import { coinsAndNotesSchema } from '../../lib/payload-schemas';

const payloadSchema = z.object({ insertedMoney: coinsAndNotesSchema });

export class MoneyInsertedEvent extends DomainEvent<z.infer<typeof payloadSchema>> {
  static override readonly eventType = EventType.MoneyInserted;
  static override readonly payloadSchema = payloadSchema;
}
