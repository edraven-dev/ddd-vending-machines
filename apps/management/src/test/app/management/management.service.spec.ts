import { getQueueToken } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { JobSchedulerJson, Queue } from 'bullmq';
import type { MockInstance } from 'vitest';
import {
  PRUNE_HEAD_OFFICES_QUEUE_NAME,
  PRUNE_INBOX_QUEUE_NAME,
  RETRY_CASH_MOVES_QUEUE_NAME,
} from '../../../app/config/bull.config';
import { ManagementService } from '../../../app/management/management.service';

const CHECK_INTERVAL_MS = 60_000;

describe('ManagementService', () => {
  const redis = new Map<string, JobSchedulerJson>();

  const aQueue = () => ({
    getJobScheduler: vi.fn<Queue['getJobScheduler']>(async (id) => redis.get(id)),
    upsertJobScheduler: vi.fn<(...args: Parameters<Queue['upsertJobScheduler']>) => Promise<void>>(
      async (id, { pattern }) => {
        redis.set(id, { key: id, name: id, pattern });
      },
    ),
  });

  const jobs = [
    {
      name: 'prune-head-offices',
      queueName: PRUNE_HEAD_OFFICES_QUEUE_NAME,
      queue: aQueue(),
      variable: 'PRUNE_HEAD_OFFICES_CRON',
      defaultPattern: '0 * * * *',
    },
    {
      name: 'prune-inbox',
      queueName: PRUNE_INBOX_QUEUE_NAME,
      queue: aQueue(),
      variable: 'PRUNE_INBOX_CRON',
      defaultPattern: '0 3 * * *',
    },
    {
      name: 'retry-cash-moves',
      queueName: RETRY_CASH_MOVES_QUEUE_NAME,
      queue: aQueue(),
      variable: 'RETRY_CASH_MOVES_CRON',
      defaultPattern: '* * * * *',
    },
  ];
  const schedulerIds = jobs.map(({ name }) => `${name}-job`);
  const [first, ...others] = jobs;
  let service: ManagementService;
  let warn: MockInstance<typeof Logger.warn>;

  const upsertsPerJob = (): number[] => jobs.map(({ queue }) => queue.upsertJobScheduler.mock.calls.length);

  const checksPerJob = (): number[] => jobs.map(({ queue }) => queue.getJobScheduler.mock.calls.length);

  beforeEach(async () => {
    vi.useFakeTimers();
    warn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
    for (const { variable } of jobs) {
      vi.stubEnv(variable, undefined);
    }
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ManagementService,
        ...jobs.map(({ queueName, queue }) => ({ provide: getQueueToken(queueName), useValue: queue })),
      ],
    }).compile();
    service = module.get<ManagementService>(ManagementService);
  });

  afterEach(() => {
    service.onModuleDestroy();
    redis.clear();
    vi.resetAllMocks();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  describe('#onModuleInit', () => {
    it.each(
      jobs.flatMap((job) => [
        { ...job, state: 'not set', value: undefined },
        { ...job, state: 'empty', value: '' },
      ]),
    )(
      'should schedule the $name job once, on its own queue, at its default times when $variable is $state',
      async ({ name, queue, variable, value, defaultPattern }) => {
        vi.stubEnv(variable, value);

        await service.onModuleInit();

        expect(queue.upsertJobScheduler.mock.calls).toStrictEqual([
          [`${name}-job`, { pattern: defaultPattern }, { name, data: null }],
        ]);
      },
    );

    it.each(jobs)('should schedule the $name job at the times in $variable', async ({ name, queue, variable }) => {
      vi.stubEnv(variable, '*/5 1 2 * *');

      await service.onModuleInit();

      expect(queue.upsertJobScheduler.mock.calls).toStrictEqual([
        [`${name}-job`, { pattern: '*/5 1 2 * *' }, { name, data: null }],
      ]);
    });

    it('should reject when a job cannot be scheduled, and start no checks', async () => {
      const error = new Error('Connection is closed.');
      first.queue.upsertJobScheduler.mockRejectedValueOnce(error);

      await expect(service.onModuleInit()).rejects.toBe(error);

      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe('checking the schedules', () => {
    it('should create every schedule again a minute after Redis lost its data, with a warning for each', async () => {
      await service.onModuleInit();
      redis.clear();

      await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS - 1);
      expect([...redis.keys()]).toStrictEqual([]);
      await vi.advanceTimersByTimeAsync(1);

      expect([...redis.keys()].toSorted()).toStrictEqual(schedulerIds.toSorted());
      for (const { queue } of jobs) {
        const [atStartup, ...later] = queue.upsertJobScheduler.mock.calls;
        expect(later).toStrictEqual([atStartup]);
      }
      expect(warn.mock.calls).toStrictEqual(
        jobs.map(({ name }) => [
          `The schedule of the ${name} job was missing in Redis and was created again`,
          'ManagementService',
        ]),
      );
    });

    it('should create only the schedule that is missing', async () => {
      await service.onModuleInit();
      redis.delete('retry-cash-moves-job');

      await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);

      expect(upsertsPerJob()).toStrictEqual([1, 1, 2]);
      expect(warn).toHaveBeenCalledOnce();
    });

    it('should look up each schedule every minute and leave it alone while it exists', async () => {
      await service.onModuleInit();

      await vi.advanceTimersByTimeAsync(3 * CHECK_INTERVAL_MS);

      for (const { name, queue } of jobs) {
        expect(queue.getJobScheduler.mock.calls).toStrictEqual([[`${name}-job`], [`${name}-job`], [`${name}-job`]]);
      }
      expect(upsertsPerJob()).toStrictEqual([1, 1, 1]);
      expect(warn).not.toHaveBeenCalled();
    });

    it('should create a schedule again each time Redis loses it', async () => {
      await service.onModuleInit();

      redis.clear();
      await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);
      redis.clear();
      await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);

      expect(upsertsPerJob()).toStrictEqual([3, 3, 3]);
    });

    it('should warn when a check fails, still check the other jobs, and check again a minute later', async () => {
      await service.onModuleInit();
      redis.clear();
      first.queue.getJobScheduler.mockRejectedValueOnce(new Error('Connection is closed.'));

      await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);

      expect([...redis.keys()]).toStrictEqual(others.map(({ name }) => `${name}-job`));
      expect(warn).toHaveBeenCalledWith(
        `Checking the schedule of the ${first.name} job failed: Error: Connection is closed.`,
        'ManagementService',
      );

      await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);

      expect([...redis.keys()].toSorted()).toStrictEqual(schedulerIds.toSorted());
    });

    it('should warn when a lost schedule cannot be created, and try again a minute later', async () => {
      await service.onModuleInit();
      redis.delete(`${first.name}-job`);
      first.queue.upsertJobScheduler.mockRejectedValueOnce(new Error('Connection is closed.'));

      await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);

      expect(redis.has(`${first.name}-job`)).toBe(false);
      expect(warn.mock.calls).toStrictEqual([
        [`Checking the schedule of the ${first.name} job failed: Error: Connection is closed.`, 'ManagementService'],
      ]);

      await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);

      expect(redis.has(`${first.name}-job`)).toBe(true);
    });

    it('should start no other check while one still waits for Redis', async () => {
      let answer: (schedule: JobSchedulerJson | undefined) => void = () => undefined;
      await service.onModuleInit();
      first.queue.getJobScheduler.mockReturnValueOnce(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );

      await vi.advanceTimersByTimeAsync(10 * CHECK_INTERVAL_MS);
      expect(checksPerJob()).toStrictEqual([1, 1, 1]);
      answer(redis.get(`${first.name}-job`));
      await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);

      expect(checksPerJob()).toStrictEqual([2, 2, 2]);
    });
  });

  describe('#onModuleDestroy', () => {
    it('should stop the checks', async () => {
      await service.onModuleInit();
      service.onModuleDestroy();

      await vi.advanceTimersByTimeAsync(10 * CHECK_INTERVAL_MS);

      expect(checksPerJob()).toStrictEqual([0, 0, 0]);
    });

    it('should let a running check end quietly and start no other one', async () => {
      let fail: (error: Error) => void = () => undefined;
      await service.onModuleInit();
      first.queue.getJobScheduler.mockReturnValueOnce(
        new Promise((_resolve, reject) => {
          fail = reject;
        }),
      );
      await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);

      service.onModuleDestroy();
      fail(new Error('Connection is closed.'));
      await vi.advanceTimersByTimeAsync(10 * CHECK_INTERVAL_MS);

      expect(warn).not.toHaveBeenCalled();
      expect(checksPerJob()).toStrictEqual([1, 1, 1]);
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});
