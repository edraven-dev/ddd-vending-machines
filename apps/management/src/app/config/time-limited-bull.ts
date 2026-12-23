import { Logger } from '@nestjs/common';
import { closeWithin } from '@vending-machines/shared/shutdown';
import { type Processor, Queue, type QueueOptions, Worker, type WorkerOptions } from 'bullmq';

const QUEUE_CLOSE_TIMEOUT_MS = 1_000;

export interface TimeLimitedWorkerOptions extends WorkerOptions {
  drainTimeoutMs: number;
}

export class TimeLimitedWorker extends Worker {
  declare readonly opts: TimeLimitedWorkerOptions;
  private readonly logger = new Logger(TimeLimitedWorker.name);

  constructor(name: string, processor: Processor | null, opts: TimeLimitedWorkerOptions) {
    super(name, processor, opts);
    // Without a listener BullMQ prints its errors with console.error
    this.on('error', (error) => this.logger.error(`The worker of ${this.name} reports an error`, error));
  }

  override close(force?: boolean): Promise<void> {
    return closeWithin(this.opts.drainTimeoutMs, super.close(force), `worker of ${this.name}`, this.logger);
  }
}

export class TimeLimitedQueue extends Queue {
  private readonly logger = new Logger(TimeLimitedQueue.name);

  constructor(name: string, opts: QueueOptions) {
    super(name, opts);
    this.on('error', (error) => this.logger.error(`The queue ${this.name} reports an error`, error));
  }

  override close(): Promise<void> {
    return closeWithin(QUEUE_CLOSE_TIMEOUT_MS, super.close(), `queue ${this.name}`, this.logger);
  }
}
