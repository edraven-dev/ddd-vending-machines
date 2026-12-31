import { z } from 'zod';
import { DomainEvent } from '../../lib/domain-event';
import { EventType } from '../../lib/event-type';
import { amountSchema, coinsAndNotesSchema } from '../../lib/payload-schemas';

const payloadSchema = z.object({ takenMoney: coinsAndNotesSchema, fee: amountSchema });

type MoneyTakenEventPayload = z.infer<typeof payloadSchema>;

export class MoneyTakenEvent extends DomainEvent<MoneyTakenEventPayload> {
  static override readonly eventType = EventType.MoneyTaken;
  static override readonly schemaVersion = 1;
  static override readonly payloadSchema = payloadSchema;
}
