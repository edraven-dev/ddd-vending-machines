import { idSchema } from '@vending-machines/shared';
import { z } from 'zod';

export const createAtmSchema = z.object({
  id: idSchema,
  number: z.int().min(1),
});

export type CreateAtmDto = z.infer<typeof createAtmSchema>;
