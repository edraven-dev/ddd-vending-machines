import { z } from 'zod';
import { DomainEvent } from '../../lib/domain-event';
import { EventType } from '../../lib/event-type';
import { amountSchema } from '../../lib/payload-schemas';

const payloadSchema = z.object({ delta: amountSchema });

type BalanceChangedEventPayload = z.infer<typeof payloadSchema>;

export class BalanceChangedEvent extends DomainEvent<BalanceChangedEventPayload> {
  static override readonly eventType = EventType.BalanceChanged;
  static override readonly schemaVersion = 1;
  static override readonly payloadSchema = payloadSchema;
}
