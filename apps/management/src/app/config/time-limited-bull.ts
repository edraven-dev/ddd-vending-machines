import { closeWithin } from '@vending-machines/shared/shutdown';
import { Queue, Worker, type WorkerOptions } from 'bullmq';

const QUEUE_CLOSE_TIMEOUT_MS = 1_000;

export interface TimeLimitedWorkerOptions extends WorkerOptions {
  drainTimeoutMs: number;
}

export class TimeLimitedWorker extends Worker {
  declare readonly opts: TimeLimitedWorkerOptions;

  override close(force?: boolean): Promise<void> {
    return closeWithin(this.opts.drainTimeoutMs, super.close(force), `worker of ${this.name}`, TimeLimitedWorker.name);
  }
}

export class TimeLimitedQueue extends Queue {
  override close(): Promise<void> {
    return closeWithin(QUEUE_CLOSE_TIMEOUT_MS, super.close(), `queue ${this.name}`, TimeLimitedQueue.name);
  }
}
