import { idSchema } from '@vending-machines/shared';
import { z } from 'zod';

export const createSnackMachineSchema = z.object({
  operationId: idSchema,
});

export type CreateSnackMachineDto = z.infer<typeof createSnackMachineSchema>;
