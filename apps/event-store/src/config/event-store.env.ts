import { defineEnv, positiveInteger } from '@vending-machines/config';
import type { z } from 'zod';

export const eventStoreEnv = defineEnv('vending_machines_event_store', {
  AMQP_MAX_QUEUE_LENGTH: positiveInteger.default(100_000),
});

export type EventStoreEnv = z.output<typeof eventStoreEnv>;
