import { getQueueToken } from '@nestjs/bullmq';
import { Test, TestingModule } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import {
  PRUNE_HEAD_OFFICES_QUEUE_NAME,
  PRUNE_INBOX_QUEUE_NAME,
  RETRY_CASH_MOVES_QUEUE_NAME,
} from '../../../app/config/bull.config';
import { ManagementService } from '../../../app/management/management.service';

describe('ManagementService', () => {
  const pruneHeadOfficesQueue = { upsertJobScheduler: vi.fn<Queue['upsertJobScheduler']>() };
  const pruneInboxQueue = { upsertJobScheduler: vi.fn<Queue['upsertJobScheduler']>() };
  const retryCashMovesQueue = { upsertJobScheduler: vi.fn<Queue['upsertJobScheduler']>() };
  let service: ManagementService;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ManagementService,
        { provide: getQueueToken(PRUNE_HEAD_OFFICES_QUEUE_NAME), useValue: pruneHeadOfficesQueue },
        { provide: getQueueToken(PRUNE_INBOX_QUEUE_NAME), useValue: pruneInboxQueue },
        { provide: getQueueToken(RETRY_CASH_MOVES_QUEUE_NAME), useValue: retryCashMovesQueue },
      ],
    }).compile();

    service = module.get<ManagementService>(ManagementService);
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  describe('#onModuleInit', () => {
    it('should schedule pruneHeadOfficesJob', async () => {
      vi.spyOn(service.constructor.prototype, 'schedulePruneHeadOfficesJob');

      await service.onModuleInit();

      expect(service.constructor.prototype.schedulePruneHeadOfficesJob).toHaveBeenCalled();
    });

    it('should schedule each job on its own queue', async () => {
      vi.stubEnv('PRUNE_HEAD_OFFICES_CRON', undefined);
      vi.stubEnv('PRUNE_INBOX_CRON', undefined);
      vi.stubEnv('RETRY_CASH_MOVES_CRON', undefined);

      await service.onModuleInit();

      expect(pruneHeadOfficesQueue.upsertJobScheduler.mock.calls).toStrictEqual([
        ['prune-head-offices-job', { pattern: '0 * * * *' }, { name: 'prune-head-offices', data: null }],
      ]);
      expect(pruneInboxQueue.upsertJobScheduler.mock.calls).toStrictEqual([
        ['prune-inbox-job', { pattern: '0 3 * * *' }, { name: 'prune-inbox', data: null }],
      ]);
      expect(retryCashMovesQueue.upsertJobScheduler.mock.calls).toStrictEqual([
        ['retry-cash-moves-job', { pattern: '* * * * *' }, { name: 'retry-cash-moves', data: null }],
      ]);
    });
  });

  describe('#schedulePruneHeadOfficesJob', () => {
    it('should upsert the prune-head-offices job scheduler with the default cron pattern', async () => {
      vi.stubEnv('PRUNE_HEAD_OFFICES_CRON', undefined);
      const jobSchedulerId = 'prune-head-offices-job';
      const repeatOptions = { pattern: '0 * * * *' };

      await service.onModuleInit();

      expect(pruneHeadOfficesQueue.upsertJobScheduler).toHaveBeenCalledWith(jobSchedulerId, repeatOptions, {
        name: 'prune-head-offices',
        data: null,
      });
    });

    it('should upsert the prune-head-offices job scheduler with the PRUNE_HEAD_OFFICES_CRON pattern', async () => {
      const pattern = '0 0 1 * *';
      vi.stubEnv('PRUNE_HEAD_OFFICES_CRON', pattern);
      const jobSchedulerId = 'prune-head-offices-job';
      const repeatOptions = { pattern };

      await service.onModuleInit();

      expect(pruneHeadOfficesQueue.upsertJobScheduler).toHaveBeenCalledWith(jobSchedulerId, repeatOptions, {
        name: 'prune-head-offices',
        data: null,
      });
    });
  });

  describe('#schedulePruneInboxJob', () => {
    it.each([undefined, ''])(
      'should upsert the prune-inbox job scheduler to run every day at 3:00 when PRUNE_INBOX_CRON is %j',
      async (cron) => {
        vi.stubEnv('PRUNE_INBOX_CRON', cron);

        await service.onModuleInit();

        expect(pruneInboxQueue.upsertJobScheduler.mock.calls).toStrictEqual([
          ['prune-inbox-job', { pattern: '0 3 * * *' }, { name: 'prune-inbox', data: null }],
        ]);
      },
    );

    it('should upsert the prune-inbox job scheduler with the PRUNE_INBOX_CRON pattern', async () => {
      vi.stubEnv('PRUNE_INBOX_CRON', '* * * * *');

      await service.onModuleInit();

      expect(pruneInboxQueue.upsertJobScheduler.mock.calls).toStrictEqual([
        ['prune-inbox-job', { pattern: '* * * * *' }, { name: 'prune-inbox', data: null }],
      ]);
    });
  });

  describe('#scheduleRetryCashMovesJob', () => {
    it.each([undefined, ''])(
      'should upsert the retry-cash-moves job scheduler to run every minute when RETRY_CASH_MOVES_CRON is %j',
      async (cron) => {
        vi.stubEnv('RETRY_CASH_MOVES_CRON', cron);

        await service.onModuleInit();

        expect(retryCashMovesQueue.upsertJobScheduler.mock.calls).toStrictEqual([
          ['retry-cash-moves-job', { pattern: '* * * * *' }, { name: 'retry-cash-moves', data: null }],
        ]);
      },
    );

    it('should upsert the retry-cash-moves job scheduler with the RETRY_CASH_MOVES_CRON pattern', async () => {
      vi.stubEnv('RETRY_CASH_MOVES_CRON', '*/5 * * * *');

      await service.onModuleInit();

      expect(retryCashMovesQueue.upsertJobScheduler.mock.calls).toStrictEqual([
        ['retry-cash-moves-job', { pattern: '*/5 * * * *' }, { name: 'retry-cash-moves', data: null }],
      ]);
    });
  });
});
