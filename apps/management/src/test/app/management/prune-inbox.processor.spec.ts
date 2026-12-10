import { Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { Inbox } from '@vending-machines/events/inbox';
import { PruneInboxProcessor } from '../../../app/management/prune-inbox.processor';

describe('PruneInboxProcessor', () => {
  const inbox = { prune: vi.fn<Inbox['prune']>(async () => 0) };
  let processor: PruneInboxProcessor;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [PruneInboxProcessor, { provide: Inbox, useValue: inbox }],
    }).compile();

    processor = module.get(PruneInboxProcessor);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe('#process', () => {
    it('should prune the inbox records processed more than 30 days ago', async () => {
      vi.spyOn(Logger, 'log').mockImplementation(() => undefined);
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-10T03:00:00.000Z'));

      await processor.process();

      expect(inbox.prune.mock.calls).toStrictEqual([[new Date('2026-11-10T03:00:00.000Z')]]);
    });

    it('should log how many records it pruned and the cutoff', async () => {
      const log = vi.spyOn(Logger, 'log').mockImplementation(() => undefined);
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-10T03:00:00.000Z'));
      inbox.prune.mockResolvedValueOnce(42);

      await processor.process();

      expect(log.mock.calls).toStrictEqual([
        ['Pruned 42 inbox records processed before 2026-11-10T03:00:00.000Z', 'PruneInboxProcessor'],
      ]);
    });

    it('should reject when the prune fails, so that the job fails', async () => {
      const log = vi.spyOn(Logger, 'log').mockImplementation(() => undefined);
      inbox.prune.mockRejectedValueOnce(new Error('Connection terminated unexpectedly'));

      await expect(processor.process()).rejects.toThrow('Connection terminated unexpectedly');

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
          `Processing job 7 of type prune-inbox with data null failed with error: Connection terminated unexpectedly\n${error.stack}`,
          'PruneInboxProcessor',
        ],
      ]);
    });
  });
});
