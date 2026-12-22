import { z } from 'zod';
import { DomainEvent } from '../../lib/domain-event';
import { EventType } from '../../lib/event-type';
import { coinsAndNotesSchema } from '../../lib/payload-schemas';

const payloadSchema = z.object({ unloadedMoney: coinsAndNotesSchema });

type MoneyUnloadedEventPayload = z.infer<typeof payloadSchema>;

export class MoneyUnloadedEvent extends DomainEvent<MoneyUnloadedEventPayload> {
  static override readonly eventType = EventType.MoneyUnloaded;
  static override readonly schemaVersion = 1;
  static override readonly payloadSchema = payloadSchema;
}
