import type { LoggerService } from '@nestjs/common';
import { SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { closeWithin } from '@vending-machines/shared/shutdown';
import { type Processor, Queue, type QueueOptions, Worker, type WorkerOptions } from 'bullmq';

const QUEUE_CLOSE_TIMEOUT_MS = 1_000;

export interface TimeLimitedWorkerOptions extends WorkerOptions {
  drainTimeoutMs: number;
  logger: LoggerService;
}

export interface TimeLimitedQueueOptions extends QueueOptions {
  logger: LoggerService;
  defaultWorkerOptions?: Omit<TimeLimitedWorkerOptions, 'connection'>;
}

export class TimeLimitedWorker extends Worker {
  declare readonly opts: TimeLimitedWorkerOptions;

  constructor(name: string, processor: Processor | null, opts: TimeLimitedWorkerOptions) {
    super(name, processor, opts);
    // Without a listener BullMQ prints its errors with console.error
    this.on('error', (error) => opts.logger.error(`The worker of ${this.name} reports an error`, error));
    this.on('failed', (_job, error) => {
      // Without the message of the error, which can quote a row
      trace.getActiveSpan()?.setAttribute('error.type', error.name).setStatus({ code: SpanStatusCode.ERROR });
    });
  }

  /** Every run of a job is a trace of its own. */
  override processJob(...args: Parameters<Worker['processJob']>): ReturnType<Worker['processJob']> {
    return trace
      .getTracer('management')
      .startActiveSpan(
        `process ${args[0].name}`,
        { root: true, kind: SpanKind.CONSUMER, attributes: { 'messaging.system': 'bullmq' } },
        (span) => super.processJob(...args).finally(() => span.end()),
      );
  }

  override close(force?: boolean): Promise<void> {
    return closeWithin(this.opts.drainTimeoutMs, super.close(force), `worker of ${this.name}`, this.opts.logger);
  }
}

export class TimeLimitedQueue extends Queue {
  declare opts: TimeLimitedQueueOptions;

  constructor(name: string, opts: TimeLimitedQueueOptions) {
    super(name, opts);
    this.on('error', (error) => opts.logger.error(`The queue ${this.name} reports an error`, error));
  }

  override close(): Promise<void> {
    return closeWithin(QUEUE_CLOSE_TIMEOUT_MS, super.close(), `queue ${this.name}`, this.opts.logger);
  }
}
