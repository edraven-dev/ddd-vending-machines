import { defineEnv, hostAndPort } from '@vending-machines/config';
import type { z } from 'zod';

export const snackMachineEnv = defineEnv('vending_machines_snack', {
  GRPC_URL: hostAndPort.default('localhost:40052'),
});

export type SnackMachineEnv = z.output<typeof snackMachineEnv>;
