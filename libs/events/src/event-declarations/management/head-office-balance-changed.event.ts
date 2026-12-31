import { z } from 'zod';
import { DomainEvent } from '../../lib/domain-event';
import { EventType } from '../../lib/event-type';
import { amountSchema } from '../../lib/payload-schemas';

const payloadSchema = z.object({ delta: amountSchema });

type HeadOfficeBalanceChangedEventPayload = z.infer<typeof payloadSchema>;

export class HeadOfficeBalanceChangedEvent extends DomainEvent<HeadOfficeBalanceChangedEventPayload> {
  static override readonly eventType = EventType.HeadOfficeBalanceChanged;
  static override readonly schemaVersion = 1;
  static override readonly payloadSchema = payloadSchema;
}
