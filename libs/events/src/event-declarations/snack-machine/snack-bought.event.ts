import { z } from 'zod';
import { DomainEvent } from '../../lib/domain-event';
import { EventType } from '../../lib/event-type';
import { formattedPriceSchema, uuidV7Schema } from '../../lib/payload-schemas';

const payloadSchema = z.object({
  slotPosition: z.int().min(1),
  snackPileQuantity: z.int().min(0),
  snackId: uuidV7Schema,
  snackPrice: formattedPriceSchema,
});

type SnackBoughtEventPayload = z.infer<typeof payloadSchema>;

export class SnackBoughtEvent extends DomainEvent<SnackBoughtEventPayload> {
  static override readonly eventType = EventType.SnackBought;
  static override readonly schemaVersion = 1;
  static override readonly payloadSchema = payloadSchema;
}
