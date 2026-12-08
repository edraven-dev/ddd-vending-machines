import { z } from 'zod';
import { DomainEvent } from '../../lib/domain-event';
import { EventType } from '../../lib/event-type';
import { amountSchema } from '../../lib/payload-schemas';

const payloadSchema = z.object({ delta: amountSchema });

export class BalanceChangedEvent extends DomainEvent<z.infer<typeof payloadSchema>> {
  static override readonly eventType = EventType.BalanceChanged;
  static override readonly payloadSchema = payloadSchema;
}
