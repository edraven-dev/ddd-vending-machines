import { defineEnvWithoutDatabase } from '@vending-machines/config';
import type { z } from 'zod';

export const eventStreamsEnv = defineEnvWithoutDatabase({});

export type EventStreamsEnv = z.output<typeof eventStreamsEnv>;
