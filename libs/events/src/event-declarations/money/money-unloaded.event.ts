import { z } from 'zod';
import { DomainEvent } from '../../lib/domain-event';
import { EventType } from '../../lib/event-type';
import { coinsAndNotesSchema } from '../../lib/payload-schemas';

const payloadSchema = z.object({ unloadedMoney: coinsAndNotesSchema });

export class MoneyUnloadedEvent extends DomainEvent<z.infer<typeof payloadSchema>> {
  static override readonly eventType = EventType.MoneyUnloaded;
  static override readonly payloadSchema = payloadSchema;
}
