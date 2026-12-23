import { defineEnv, hostAndPort } from '@vending-machines/config';
import type { z } from 'zod';

export const atmEnv = defineEnv('vending_machines_atm', {
  GRPC_URL: hostAndPort.default('localhost:40051'),
});

export type AtmEnv = z.output<typeof atmEnv>;
