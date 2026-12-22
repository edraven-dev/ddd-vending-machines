import { positiveIntegerFromEnv } from '@vending-machines/shared/env';
import { closeWithin } from '@vending-machines/shared/shutdown';
import { Queue, Worker } from 'bullmq';

const jobDrainTimeoutMs = positiveIntegerFromEnv('JOB_DRAIN_TIMEOUT_MS', 10_000);
const QUEUE_CLOSE_TIMEOUT_MS = 1_000;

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
