import { EntityManager } from '@mikro-orm/core';
import { BullModule, getQueueToken, type WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type SpanContext, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { ConfigModule } from '@vending-machines/config';
import { Inbox } from '@vending-machines/events/application';
import { LoggerModule } from '@vending-machines/logger';
import { UnitOfWork } from '@vending-machines/shared/application';
import { Job, type Processor, Queue, Worker } from 'bullmq';
import { once } from 'node:events';
import type { MockInstance } from 'vitest';
import { recordSpans } from '../../../../../../tools/vitest/record-spans';
import { managementEnv } from '../../../config/management.env';
import { CashMoveRepository } from '../../../domain/cash-move.repository';
import { HeadOfficeRepository } from '../../../domain/head-office.repository';
import {
  BullConfig,
  PRUNE_HEAD_OFFICES_QUEUE_NAME,
  PRUNE_INBOX_QUEUE_NAME,
  RETRY_CASH_MOVES_QUEUE_NAME,
} from '../../../infrastructure/jobs/bull.config';
import { JobSchedulerService } from '../../../infrastructure/jobs/job-scheduler.service';
import { PruneHeadOfficesProcessor } from '../../../infrastructure/jobs/prune-head-offices.processor';
import { PruneInboxProcessor } from '../../../infrastructure/jobs/prune-inbox.processor';
import { RetryCashMovesProcessor } from '../../../infrastructure/jobs/retry-cash-moves.processor';
import {
  TimeLimitedQueue,
  TimeLimitedWorker,
  type TimeLimitedWorkerOptions,
} from '../../../infrastructure/jobs/time-limited-bull';
import { ManagementModule } from '../../../management.module';

vi.mock('@nestjs/microservices', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ClientProxyFactory: { create: () => ({ getService: () => ({}) }) },
}));

const providedByDatabaseModule: unknown[] = [
  UnitOfWork,
  HeadOfficeRepository,
  CashMoveRepository,
  Inbox,
  EntityManager,
];

const ignore = (): void => undefined;

const runningTimers = (): number => process.getActiveResourcesInfo().filter((type) => type === 'Timeout').length;

describe('Time-limited BullMQ', () => {
  const refused = { host: '127.0.0.1', port: 1, retryStrategy: () => null };
  const workerOptions: TimeLimitedWorkerOptions = { connection: refused, drainTimeoutMs: 200, logger: Logger };
  let warn: MockInstance<typeof Logger.warn>;

  beforeEach(() => {
    // BullMQ still reports refused connections after a test has ended
    Logger.overrideLogger(false);
    warn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  describe.each([
    {
      name: 'TimeLimitedWorker',
      create: () => new TimeLimitedWorker('jobs', null, workerOptions),
      spyOnClose: () => vi.spyOn(Worker.prototype, 'close'),
      limitMs: workerOptions.drainTimeoutMs,
      report: 'The worker of jobs reports an error',
      warning: 'The worker of jobs did not close within 200 ms; shutting down without it',
    },
    {
      name: 'TimeLimitedQueue',
      create: () => new TimeLimitedQueue('jobs', { connection: refused, logger: Logger }),
      spyOnClose: () => vi.spyOn(Queue.prototype, 'close'),
      limitMs: 1_000,
      report: 'The queue jobs reports an error',
      warning: 'The queue jobs did not close within 1000 ms; shutting down without it',
    },
  ])('$name', ({ create, spyOnClose, limitMs, report, warning }) => {
    it('should log the errors of BullMQ', async () => {
      const logError = vi.spyOn(Logger, 'error');

      create();

      await vi.waitFor(() =>
        expect(logError).toHaveBeenCalledWith(report, expect.objectContaining({ code: 'ECONNREFUSED' })),
      );
    });

    it('should keep the process alive while BullMQ closes, then leave no timer and no warning', async () => {
      let finish: () => void = () => undefined;
      spyOnClose().mockReturnValue(
        new Promise((resolve) => {
          finish = resolve;
        }),
      );
      const target = create();
      const timers = runningTimers();

      const closing = target.close();
      expect(runningTimers()).toBe(timers + 1);
      finish();
      await closing;

      expect(runningTimers()).toBe(timers);
      expect(warn).not.toHaveBeenCalled();
    });

    it('should warn and stop waiting once the limit has passed', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      spyOnClose().mockReturnValue(new Promise(() => undefined));
      const closed = vi.fn<() => void>();

      void create().close().then(closed);
      await vi.advanceTimersByTimeAsync(limitMs - 1);
      expect(closed).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);

      expect(closed).toHaveBeenCalledOnce();
      expect(warn.mock.calls).toStrictEqual([[warning]]);
    });

    it('should pass on an error of BullMQ within the limit', async () => {
      const error = new Error('Connection is closed.');
      spyOnClose().mockRejectedValue(error);
      const target = create();
      const timers = runningTimers();

      await expect(target.close()).rejects.toBe(error);

      expect(runningTimers()).toBe(timers);
      expect(warn).not.toHaveBeenCalled();
    });

    it('should ignore an error of BullMQ after the limit', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const unhandled = vi.fn<(reason: unknown) => void>();
      process.on('unhandledRejection', unhandled);
      onTestFinished(() => {
        process.off('unhandledRejection', unhandled);
      });
      let fail: (error: Error) => void = () => undefined;
      spyOnClose().mockReturnValue(
        new Promise((_resolve, reject) => {
          fail = reject;
        }),
      );

      void create().close();
      await vi.advanceTimersByTimeAsync(limitMs);
      fail(new Error('Connection is closed.'));
      await new Promise((resolve) => setImmediate(resolve));

      expect(unhandled).not.toHaveBeenCalled();
    });
  });

  it('should pass on whether to force a worker to close', async () => {
    const close = vi.spyOn(Worker.prototype, 'close').mockResolvedValue();
    const worker = new TimeLimitedWorker('jobs', null, workerOptions);

    await worker.close(true);

    expect(close.mock.calls).toStrictEqual([[true]]);
  });

  describe('running a job', () => {
    const spans = recordSpans();

    const run = async (processor: Processor, onFailed: () => void = ignore): Promise<void> => {
      const worker = new TimeLimitedWorker('jobs', processor, { ...workerOptions, autorun: false });
      worker.on('failed', onFailed);
      const job = new Job(new TimeLimitedQueue('jobs', { connection: refused, logger: Logger }), 'prune', null);
      vi.spyOn(job, 'moveToCompleted').mockResolvedValue(undefined);
      vi.spyOn(job, 'moveToFailed').mockResolvedValue(undefined);
      await worker.processJob(job, 'token');
    };

    it('should give each run a trace of its own', async () => {
      let ranIn: SpanContext | undefined;

      await trace.getTracer('spec').startActiveSpan('earlier run', () =>
        run(async () => {
          ranIn = trace.getActiveSpan()?.spanContext();
        }),
      );

      const [span] = spans.getFinishedSpans();
      expect(span).toMatchObject({
        name: 'process prune',
        kind: SpanKind.CONSUMER,
        attributes: { 'messaging.system': 'bullmq' },
        status: { code: SpanStatusCode.UNSET },
      });
      expect(span.parentSpanContext).toBeUndefined();
      expect(ranIn).toStrictEqual(span.spanContext());
    });

    it('should mark the span of a failed run without the text of the error, and report the failure in the same trace', async () => {
      let reportedIn: SpanContext | undefined;

      await run(
        async () => {
          throw new TypeError('Key (id)=(1) already exists');
        },
        () => {
          reportedIn = trace.getActiveSpan()?.spanContext();
        },
      );

      const [span] = spans.getFinishedSpans();
      expect(span.status).toStrictEqual({ code: SpanStatusCode.ERROR });
      expect(span.attributes).toMatchObject({ 'error.type': 'TypeError' });
      expect(reportedIn).toStrictEqual(span.spanContext());
    });
  });

  describe('while Redis is unreachable', () => {
    let reconnectDelayMs: number | null;
    const unreachable = { ...refused, retryStrategy: () => reconnectDelayMs };

    beforeEach(() => {
      reconnectDelayMs = 50;
    });

    afterEach(() => {
      reconnectDelayMs = null;
    });

    it('should give up on a worker at the limit, while the worker of BullMQ still waits', async () => {
      const limited = new TimeLimitedWorker('jobs', async () => undefined, {
        ...workerOptions,
        connection: unreachable,
      });
      const plain = new Worker('jobs', async () => undefined, { connection: unreachable });
      onTestFinished(async () => {
        await limited.closing;
        await plain.closing;
      });
      await Promise.all([limited, plain].map((worker) => once(worker.on('error', ignore), 'error')));
      const plainClosed = vi.fn<() => void>();

      void plain.close().then(plainClosed);
      const startedAt = performance.now();
      await limited.close();
      const elapsedMs = performance.now() - startedAt;

      expect(plainClosed).not.toHaveBeenCalled();
      expect(elapsedMs).toBeGreaterThan(workerOptions.drainTimeoutMs - 10);
      expect(elapsedMs).toBeLessThan(workerOptions.drainTimeoutMs + 2_000);
      expect(warn.mock.calls).toStrictEqual([
        ['The worker of jobs did not close within 200 ms; shutting down without it'],
      ]);
    });

    it('should limit every queue and worker of the management module, and log their errors under the name of their config', async () => {
      vi.stubEnv('JOB_DRAIN_TIMEOUT_MS', '7000');
      vi.stubEnv('GRPC_DEADLINE_MS', undefined);
      const logError = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
      vi.spyOn(BullConfig.prototype, 'createSharedConfiguration').mockReturnValue({ connection: unreachable });
      const module = await Test.createTestingModule({
        imports: [
          ConfigModule.forRoot(managementEnv),
          LoggerModule,
          BullModule.forRootAsync({ useClass: BullConfig }),
          ManagementModule,
        ],
      })
        .useMocker((token) => (providedByDatabaseModule.includes(token) ? {} : undefined))
        .overrideProvider(JobSchedulerService)
        .useValue({})
        .compile();
      await module.init();

      const queues = [PRUNE_HEAD_OFFICES_QUEUE_NAME, PRUNE_INBOX_QUEUE_NAME, RETRY_CASH_MOVES_QUEUE_NAME].map((name) =>
        module.get<Queue>(getQueueToken(name)),
      );
      const workers = [PruneHeadOfficesProcessor, PruneInboxProcessor, RetryCashMovesProcessor].map(
        (processor) => module.get<WorkerHost<TimeLimitedWorker>>(processor).worker,
      );
      const reports = [
        ...queues.map(({ name }) => `The queue ${name} reports an error`),
        ...workers.map(({ name }) => `The worker of ${name} reports an error`),
      ];
      await vi.waitFor(() => {
        for (const report of reports) {
          expect(logError).toHaveBeenCalledWith(report, expect.any(Error), BullConfig.name);
        }
      });
      const closing = module.close();
      reconnectDelayMs = null;
      await closing;

      expect(queues.map((queue) => queue.constructor)).toStrictEqual(queues.map(() => TimeLimitedQueue));
      expect(workers.map((worker) => worker.constructor)).toStrictEqual(workers.map(() => TimeLimitedWorker));
      expect(workers.map((worker) => worker.opts.drainTimeoutMs)).toStrictEqual(workers.map(() => 7_000));
    });
  });
});
