import { BullModule } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { Inbox } from '@vending-machines/events/application';
import { LoggerModule } from '@vending-machines/logger';
import { EventEmitter } from 'node:events';
import type { MockInstance } from 'vitest';
import { PruneInboxProcessor } from '../../../infrastructure/jobs/prune-inbox.processor';

describe('PruneInboxProcessor', () => {
  const now = new Date('2026-12-10T03:00:00.000Z');
  const cutoff = new Date('2026-11-10T03:00:00.000Z');
  const batchSize = 10_000;
  const inbox = { prune: vi.fn<Inbox['prune']>(async () => 0) };
  let processor: PruneInboxProcessor;
  let log: MockInstance<typeof Logger.log>;

  beforeEach(async () => {
    BullModule.workerClass = EventEmitter;
    const module: TestingModule = await Test.createTestingModule({
      imports: [LoggerModule, BullModule.forRoot({ connection: {} }), BullModule.registerQueue()],
      providers: [PruneInboxProcessor, { provide: Inbox, useValue: inbox }],
    }).compile();
    await module.init();

    processor = module.get(PruneInboxProcessor);
    log = vi.spyOn(Logger, 'log').mockImplementation(() => undefined);
    vi.useFakeTimers({ now, toFake: ['Date'] });
  });

  afterEach(() => {
    vi.resetAllMocks();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe('#process', () => {
    it('should prune the inbox records processed more than 30 days ago in one batch when it is not full', async () => {
      inbox.prune.mockResolvedValueOnce(batchSize - 1);

      await processor.process();

      expect(inbox.prune.mock.calls).toStrictEqual([[cutoff, batchSize]]);
    });

    it('should log how many records it pruned and the cutoff', async () => {
      inbox.prune.mockResolvedValueOnce(42);

      await processor.process();

      expect(log.mock.calls).toStrictEqual([
        ['Pruned 42 inbox records processed before 2026-11-10T03:00:00.000Z', 'PruneInboxProcessor'],
      ]);
    });

    it('should repeat full batches with the same cutoff until one is not full, and log the total once', async () => {
      const batches = [batchSize, batchSize, 42];
      for (const deleted of batches) {
        inbox.prune.mockImplementationOnce(async () => {
          vi.advanceTimersByTime(60_000);
          return deleted;
        });
      }

      await processor.process();

      expect(inbox.prune.mock.calls).toStrictEqual(batches.map(() => [cutoff, batchSize]));
      expect(log.mock.calls).toStrictEqual([
        ['Pruned 20042 inbox records processed before 2026-11-10T03:00:00.000Z', 'PruneInboxProcessor'],
      ]);
    });

    it('should end with an empty batch when the records fill the batches exactly', async () => {
      inbox.prune.mockResolvedValueOnce(batchSize).mockResolvedValueOnce(batchSize);

      await processor.process();

      expect(inbox.prune).toHaveBeenCalledTimes(3);
      expect(log.mock.calls).toStrictEqual([
        ['Pruned 20000 inbox records processed before 2026-11-10T03:00:00.000Z', 'PruneInboxProcessor'],
      ]);
    });

    it('should stop after the current batch when the worker starts closing, and log what it pruned so far', async () => {
      inbox.prune.mockResolvedValueOnce(batchSize).mockImplementationOnce(async () => {
        processor.worker.emit('closing', 'closing queue');
        return batchSize;
      });

      await processor.process();

      expect(inbox.prune).toHaveBeenCalledTimes(2);
      expect(log.mock.calls).toStrictEqual([
        ['Pruned 20000 inbox records processed before 2026-11-10T03:00:00.000Z', 'PruneInboxProcessor'],
      ]);
    });

    it('should reject when a batch fails after another one succeeded, so that the job fails', async () => {
      inbox.prune
        .mockResolvedValueOnce(batchSize)
        .mockRejectedValueOnce(new Error('Connection terminated unexpectedly'));

      await expect(processor.process()).rejects.toThrow('Connection terminated unexpectedly');

      expect(inbox.prune).toHaveBeenCalledTimes(2);
      expect(log).not.toHaveBeenCalled();
    });
  });

  describe('#onFailed', () => {
    it('should log the failed job with the error', () => {
      const logError = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
      const error = new Error('Connection terminated unexpectedly');

      processor.onFailed({ id: '7', name: 'prune-inbox', data: null }, error);

      expect(logError.mock.calls).toStrictEqual([
        [
          'Processing job 7 of type prune-inbox with data null failed with error: Connection terminated unexpectedly',
          error,
          'PruneInboxProcessor',
        ],
      ]);
    });
  });
});
