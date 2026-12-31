import { idSchema } from '@vending-machines/shared';
import { z } from 'zod';

export const loadMoneySchema = z.object({
  id: idSchema,
  money: z.tuple([z.int(), z.int(), z.int(), z.int(), z.int(), z.int()]),
  operationId: idSchema,
});

export type LoadMoneyDto = z.infer<typeof loadMoneySchema>;
