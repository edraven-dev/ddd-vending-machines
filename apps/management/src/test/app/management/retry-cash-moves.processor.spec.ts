import { GatewayTimeoutException, Logger, NotFoundException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { Id, Money } from '@vending-machines/shared';
import { CashMove, CashMoveKind } from '../../../app/management/cash-move';
import { CashMovesService } from '../../../app/management/cash-moves.service';
import { RetryCashMovesProcessor } from '../../../app/management/retry-cash-moves.processor';

describe('RetryCashMovesProcessor', () => {
  const lastAttemptAt = new Date('2026-12-10T11:59:00.000Z');
  const moves = [
    new CashMove(Id.generate(), CashMoveKind.LoadToAtm, Id.generate(), Id.generate(), Money.Dollar, 1, lastAttemptAt),
    new CashMove(
      Id.generate(),
      CashMoveKind.UnloadFromSnackMachine,
      Id.generate(),
      Id.generate(),
      Money.None,
      0,
      lastAttemptAt,
    ),
    new CashMove(Id.generate(), CashMoveKind.LoadToAtm, Id.generate(), Id.generate(), Money.None, 4, lastAttemptAt),
  ];
  const cashMovesService = {
    findStale: vi.fn<CashMovesService['findStale']>(async () => moves),
    run: vi.fn<CashMovesService['run']>(async () => undefined),
  };
  let processor: RetryCashMovesProcessor;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [RetryCashMovesProcessor, { provide: CashMovesService, useValue: cashMovesService }],
    }).compile();

    processor = module.get(RetryCashMovesProcessor);
  });

  afterEach(() => {
    vi.resetAllMocks();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe('#process', () => {
    it('should find the moves last attempted more than 30 s ago', async () => {
      vi.useFakeTimers({ now: new Date('2026-12-10T12:00:00.000Z'), toFake: ['Date'] });

      await processor.process();

      expect(cashMovesService.findStale.mock.calls).toStrictEqual([[new Date('2026-12-10T11:59:30.000Z')]]);
    });

    it('should run every stale move, one after another, in the order they were found', async () => {
      const running: string[] = [];
      cashMovesService.run.mockImplementation(async (move) => {
        running.push(`start ${move.id.value}`);
        await Promise.resolve();
        running.push(`end ${move.id.value}`);
      });

      await processor.process();

      expect(cashMovesService.run.mock.calls).toStrictEqual(moves.map((move) => [move]));
      expect(running).toStrictEqual(moves.flatMap((move) => [`start ${move.id.value}`, `end ${move.id.value}`]));
    });

    it('should warn about a move that failed, naming the move and the reason, and still run the next ones', async () => {
      const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      const [timedOut, refused, completed] = moves;
      cashMovesService.run
        .mockRejectedValueOnce(new GatewayTimeoutException())
        .mockRejectedValueOnce(new NotFoundException(`Snack machine with id ${refused.machineId.value} not found`));

      await expect(processor.process()).resolves.toBeUndefined();

      expect(cashMovesService.run.mock.calls).toStrictEqual([[timedOut], [refused], [completed]]);
      expect(warn.mock.calls).toStrictEqual([
        [`Cash move ${timedOut.id.value} failed: GatewayTimeoutException: Gateway Timeout`, 'RetryCashMovesProcessor'],
        [
          `Cash move ${refused.id.value} failed: NotFoundException: Snack machine with id ${refused.machineId.value} not found`,
          'RetryCashMovesProcessor',
        ],
      ]);
    });

    it('should run nothing and warn about nothing when no move is stale', async () => {
      const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      cashMovesService.findStale.mockResolvedValueOnce([]);

      await processor.process();

      expect(cashMovesService.run).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
    });

    it('should reject when the stale moves cannot be found, so that the job fails', async () => {
      cashMovesService.findStale.mockRejectedValueOnce(new Error('Connection terminated unexpectedly'));

      await expect(processor.process()).rejects.toThrow('Connection terminated unexpectedly');

      expect(cashMovesService.run).not.toHaveBeenCalled();
    });
  });

  describe('#onFailed', () => {
    it('should log the failed job with the error', () => {
      const logError = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
      const error = new Error('Connection terminated unexpectedly');

      processor.onFailed({ id: '7', name: 'retry-cash-moves', data: null }, error);

      expect(logError.mock.calls).toStrictEqual([
        [
          `Processing job 7 of type retry-cash-moves with data null failed with error: Connection terminated unexpectedly\n${error.stack}`,
          'RetryCashMovesProcessor',
        ],
      ]);
    });
  });
});
