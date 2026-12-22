import { z } from 'zod';
import { DomainEvent } from '../../lib/domain-event';
import { EventType } from '../../lib/event-type';
import { formattedPriceSchema, uuidV7Schema } from '../../lib/payload-schemas';
import type { Upcasters } from '../../lib/upcaster';

const payloadSchema = z.object({
  slotPosition: z.int().min(1),
  snackPileQuantity: z.int().min(0),
  snackId: uuidV7Schema,
  snackPrice: formattedPriceSchema.nullable(),
});

type SnackBoughtEventPayload = z.infer<typeof payloadSchema>;

export class SnackBoughtEvent extends DomainEvent<SnackBoughtEventPayload> {
  static override readonly eventType = EventType.SnackBought;
  static override readonly schemaVersion = 2;
  static override readonly payloadSchema = payloadSchema;
  static override readonly upcasters: Upcasters = {
    1: (payload) => ({ snackPrice: null, ...payload }),
  };
}
