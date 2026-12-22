import { Logger } from '@nestjs/common';

export const closeWithin = (
  limitMs: number,
  closing: Promise<unknown> | undefined,
  target: string,
  context: string,
): Promise<void> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      Logger.warn(`The ${target} did not close within ${limitMs} ms; shutting down without it`, context);
      resolve();
    }, limitMs);
    Promise.resolve(closing)
      .finally(() => clearTimeout(timer))
      .then(() => resolve(), reject);
  });
