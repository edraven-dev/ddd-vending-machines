import { ConfigService, defineEnv, type SharedEnv } from '@vending-machines/config';
import { z } from 'zod';

export const env = defineEnv('vending_machines_events', {
  RABBITMQ_MANAGEMENT_URL: z
    .url({ protocol: /^https?$/, error: 'must be an http:// or https:// URL' })
    .default('http://rabbitmq:rabbitmq@localhost:15672'),
}).parse(process.env);

export const config = new ConfigService<SharedEnv, true>(env);
