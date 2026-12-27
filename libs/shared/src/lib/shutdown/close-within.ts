import type { LoggerService } from '@nestjs/common';

export const closeWithin = (
  limitMs: number,
  closing: Promise<unknown> | undefined,
  target: string,
  logger: LoggerService,
): Promise<void> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      logger.warn(`The ${target} did not close within ${limitMs} ms; shutting down without it`);
      resolve();
    }, limitMs);
    Promise.resolve(closing)
      .finally(() => clearTimeout(timer))
      .then(() => resolve(), reject);
  });
