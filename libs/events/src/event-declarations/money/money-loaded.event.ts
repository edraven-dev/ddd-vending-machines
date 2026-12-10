import { z } from 'zod';
import { DomainEvent } from '../../lib/domain-event';
import { EventType } from '../../lib/event-type';
import { coinsAndNotesSchema } from '../../lib/payload-schemas';

const payloadSchema = z.object({ loadedMoney: coinsAndNotesSchema });

type MoneyLoadedEventPayload = z.infer<typeof payloadSchema>;

export class MoneyLoadedEvent extends DomainEvent<MoneyLoadedEventPayload> {
  static override readonly eventType = EventType.MoneyLoaded;
  static override readonly schemaVersion = 1;
  static override readonly payloadSchema = payloadSchema;
}
