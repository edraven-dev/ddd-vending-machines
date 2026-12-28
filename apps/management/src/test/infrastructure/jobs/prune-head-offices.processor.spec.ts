import { Logger } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { LoggerModule } from '@vending-machines/logger';
import { Job } from 'bullmq';
import { PruneHeadOfficesService } from '../../../application/prune-head-offices.service';
import { PruneHeadOfficesProcessor } from '../../../infrastructure/jobs/prune-head-offices.processor';

describe('PruneHeadOfficesProcessor', () => {
  const pruneHeadOfficesService = { pruneExpired: vi.fn<PruneHeadOfficesService['pruneExpired']>() };
  let processor: PruneHeadOfficesProcessor;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [LoggerModule],
      providers: [PruneHeadOfficesProcessor, { provide: PruneHeadOfficesService, useValue: pruneHeadOfficesService }],
    }).compile();

    processor = module.get<PruneHeadOfficesProcessor>(PruneHeadOfficesProcessor);
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  describe('#process', () => {
    it('should prune the expired head offices', async () => {
      await processor.process();

      expect(pruneHeadOfficesService.pruneExpired).toHaveBeenCalledOnce();
    });

    it('should fail the job if the expired head offices cannot be found', async () => {
      const error = new Error('connection lost');
      pruneHeadOfficesService.pruneExpired.mockRejectedValueOnce(error);

      await expect(processor.process()).rejects.toBe(error);
    });
  });

  describe('#onActive', () => {
    it('should log debug message', () => {
      const loggerDebug = vi.spyOn(Logger, 'debug').mockImplementation(() => undefined);
      const job = { id: 'prune-head-offices', name: 'prune-head-offices', data: {} } as Job;

      processor.onActive(job);

      expect(loggerDebug).toHaveBeenCalledWith(
        `Processing job ${job.id} of type ${job.name} with data ${JSON.stringify(job.data)}...`,
        'PruneHeadOfficesProcessor',
      );
    });
  });

  describe('#onFailed', () => {
    it('should log error message', () => {
      const loggerError = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
      const job = { id: 'prune-head-offices', name: 'prune-head-offices', data: {} } as Job;
      const error = new Error('test');

      processor.onFailed(job, error);

      expect(loggerError).toHaveBeenCalledWith(
        `Processing job ${job.id} of type ${job.name} with data ${JSON.stringify(job.data)} failed with error: ${error.message}`,
        error,
        'PruneHeadOfficesProcessor',
      );
    });
  });
});
