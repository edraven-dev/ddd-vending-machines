import { z } from 'zod';

export const uuidV7Schema = z.uuidv7().lowercase();

export const schemaVersionSchema = z.int32().min(1);

const pieceCount = z.int().min(0);

export const coinsAndNotesSchema = z.tuple([pieceCount, pieceCount, pieceCount, pieceCount, pieceCount, pieceCount]);

export const amountSchema = z.string().regex(/^-?\d+\.\d{2}$/, 'Expected an amount such as 0.01');

export const formattedPriceSchema = z
  .string()
  .regex(/^\d{1,3}(?:,\d{3})*\.\d{2}$/, 'Expected a price such as 2.50 or 1,000.00');
