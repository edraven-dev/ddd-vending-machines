import { z } from 'zod';
import { DomainEvent } from '../../lib/domain-event';
import { EventType } from '../../lib/event-type';
import { coinsAndNotesSchema } from '../../lib/payload-schemas';

const payloadSchema = z.object({ loadedMoney: coinsAndNotesSchema });

export class MoneyLoadedEvent extends DomainEvent<z.infer<typeof payloadSchema>> {
  static override readonly eventType = EventType.MoneyLoaded;
  static override readonly payloadSchema = payloadSchema;
}
