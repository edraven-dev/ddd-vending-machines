import { BullModule, getQueueToken, type WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Queue, Worker } from 'bullmq';
import { once } from 'node:events';
import type { MockInstance } from 'vitest';
import {
  BullConfig,
  PRUNE_HEAD_OFFICES_QUEUE_NAME,
  PRUNE_INBOX_QUEUE_NAME,
  RETRY_CASH_MOVES_QUEUE_NAME,
} from '../../../app/config/bull.config';
import { TimeLimitedQueue, TimeLimitedWorker } from '../../../app/config/time-limited-bull';
import { ManagementModule } from '../../../app/management/management.module';
import { ManagementService } from '../../../app/management/management.service';
import { PruneHeadOfficesProcessor } from '../../../app/management/prune-head-offices.processor';
import { PruneInboxProcessor } from '../../../app/management/prune-inbox.processor';
import { RetryCashMovesProcessor } from '../../../app/management/retry-cash-moves.processor';

const jobDrainTimeoutMs = vi.hoisted(() => {
  const timeoutMs = 200;
  vi.stubEnv('JOB_DRAIN_TIMEOUT_MS', `${timeoutMs}`);
  return timeoutMs;
});

vi.mock('@nestjs/microservices', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ClientProxyFactory: { create: () => ({ getService: () => ({}) }) },
}));

const ignore = (): void => undefined;

const runningTimers = (): number => process.getActiveResourcesInfo().filter((type) => type === 'Timeout').length;

describe('Time-limited BullMQ', () => {
  const refused = { host: '127.0.0.1', port: 1, retryStrategy: () => null };
  let warn: MockInstance<typeof Logger.warn>;

  beforeEach(() => {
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
      create: () => new TimeLimitedWorker('jobs', null, { connection: refused }).on('error', ignore),
      spyOnClose: () => vi.spyOn(Worker.prototype, 'close'),
      limitMs: jobDrainTimeoutMs,
      warning: 'The worker of jobs did not close within 200 ms; shutting down without it',
    },
    {
      name: 'TimeLimitedQueue',
      create: () => new TimeLimitedQueue('jobs', { connection: refused }).on('error', ignore),
      spyOnClose: () => vi.spyOn(Queue.prototype, 'close'),
      limitMs: 1_000,
      warning: 'The queue jobs did not close within 1000 ms; shutting down without it',
    },
  ])('$name', ({ name, create, spyOnClose, limitMs, warning }) => {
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
      expect(warn.mock.calls).toStrictEqual([[warning, name]]);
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
    const worker = new TimeLimitedWorker('jobs', null, { connection: refused }).on('error', ignore);

    await worker.close(true);

    expect(close.mock.calls).toStrictEqual([[true]]);
  });

  it('should wait 10 s for a worker by default', async () => {
    vi.stubEnv('JOB_DRAIN_TIMEOUT_MS', undefined);
    vi.resetModules();
    const { TimeLimitedWorker: DefaultWorker } = await import('../../../app/config/time-limited-bull');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.spyOn(Worker.prototype, 'close').mockReturnValue(new Promise(() => undefined));
    const worker = new DefaultWorker('jobs', null, { connection: refused }).on('error', ignore);

    void worker.close();
    await vi.advanceTimersByTimeAsync(9_999);
    expect(warn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(warn.mock.calls).toStrictEqual([
      ['The worker of jobs did not close within 10000 ms; shutting down without it', 'TimeLimitedWorker'],
    ]);
  });

  it('should refuse an invalid JOB_DRAIN_TIMEOUT_MS', async () => {
    vi.stubEnv('JOB_DRAIN_TIMEOUT_MS', '0');
    vi.resetModules();

    await expect(import('../../../app/config/time-limited-bull')).rejects.toThrow(
      'JOB_DRAIN_TIMEOUT_MS must be a positive integer, got "0"',
    );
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
      const limited = new TimeLimitedWorker('jobs', async () => undefined, { connection: unreachable });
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
      expect(elapsedMs).toBeGreaterThan(jobDrainTimeoutMs - 10);
      expect(elapsedMs).toBeLessThan(jobDrainTimeoutMs + 2_000);
      expect(warn.mock.calls).toStrictEqual([
        ['The worker of jobs did not close within 200 ms; shutting down without it', 'TimeLimitedWorker'],
      ]);
    });

    it('should limit every queue and worker of the management module', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      vi.spyOn(BullConfig.prototype, 'createSharedConfiguration').mockReturnValue({ connection: unreachable });
      const module = await Test.createTestingModule({
        imports: [BullModule.forRootAsync({ useClass: BullConfig }), ManagementModule],
      })
        .useMocker(() => ({}))
        .overrideProvider(ManagementService)
        .useValue({})
        .compile();
      await module.init();

      const queues = [PRUNE_HEAD_OFFICES_QUEUE_NAME, PRUNE_INBOX_QUEUE_NAME, RETRY_CASH_MOVES_QUEUE_NAME].map((name) =>
        module.get<Queue>(getQueueToken(name)),
      );
      const workers = [PruneHeadOfficesProcessor, PruneInboxProcessor, RetryCashMovesProcessor].map(
        (processor) => module.get<WorkerHost>(processor).worker,
      );
      const closing = module.close();
      reconnectDelayMs = null;
      await closing;

      expect(queues.map((queue) => queue.constructor)).toStrictEqual(queues.map(() => TimeLimitedQueue));
      expect(workers.map((worker) => worker.constructor)).toStrictEqual(workers.map(() => TimeLimitedWorker));
    });
  });
});
