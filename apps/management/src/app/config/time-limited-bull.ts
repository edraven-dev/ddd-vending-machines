import { Logger } from '@nestjs/common';
import { positiveIntegerFromEnv } from '@vending-machines/shared/env';
import { Queue, Worker } from 'bullmq';

const jobDrainTimeoutMs = positiveIntegerFromEnv('JOB_DRAIN_TIMEOUT_MS', 10_000);
const QUEUE_CLOSE_TIMEOUT_MS = 1_000;

const closeWithin = (limitMs: number, closing: Promise<void>, target: string, context: string): Promise<void> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      Logger.warn(`The ${target} did not close within ${limitMs} ms; shutting down without it`, context);
      resolve();
    }, limitMs);
    closing.finally(() => clearTimeout(timer)).then(resolve, reject);
  });

export class TimeLimitedWorker extends Worker {
  override close(force?: boolean): Promise<void> {
    return closeWithin(jobDrainTimeoutMs, super.close(force), `worker of ${this.name}`, TimeLimitedWorker.name);
  }
}

export class TimeLimitedQueue extends Queue {
  override close(): Promise<void> {
    return closeWithin(QUEUE_CLOSE_TIMEOUT_MS, super.close(), `queue ${this.name}`, TimeLimitedQueue.name);
  }
}
