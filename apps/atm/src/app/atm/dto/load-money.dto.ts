import { idSchema } from '@vending-machines/shared';
import { unloadMoneySchema } from '@vending-machines/shared/nest';
import type { z } from 'zod';

export const loadMoneySchema = unloadMoneySchema.extend({
  id: idSchema,
  operationId: idSchema,
});

export type LoadMoneyDto = z.infer<typeof loadMoneySchema>;
