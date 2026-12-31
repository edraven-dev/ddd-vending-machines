import { EntityManager } from '@mikro-orm/core';
import { BullModule } from '@nestjs/bullmq';
import { GatewayTimeoutException, Logger } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { trace } from '@opentelemetry/api';
import { LoggerModule } from '@vending-machines/logger';
import { Id, Money } from '@vending-machines/shared';
import { EntityNotFoundException } from '@vending-machines/shared/application';
import { EventEmitter } from 'node:events';
import type { MockInstance } from 'vitest';
import { recordSpans } from '../../../../../../tools/vitest/record-spans';
import { CashMovesService } from '../../../application/cash-moves.service';
import { CashMove, CashMoveKind } from '../../../domain/cash-move';
import { RetryCashMovesProcessor } from '../../../infrastructure/jobs/retry-cash-moves.processor';
import CashMoveEntity from '../../../infrastructure/persistence/cash-move.entity';

describe('RetryCashMovesProcessor', () => {
  recordSpans();
  const lastAttemptAt = new Date('2026-12-10T11:59:00.000Z');
  const now = new Date('2026-12-10T12:00:00.000Z');
  const moves = [
    new CashMove(Id.generate(), CashMoveKind.LoadToAtm, Id.generate(), Id.generate(), Money.Dollar, 1, lastAttemptAt),
    new CashMove(
      Id.generate(),
      CashMoveKind.UnloadFromSnackMachine,
      Id.generate(),
      Id.generate(),
      Money.None,
      1,
      lastAttemptAt,
    ),
    new CashMove(Id.generate(), CashMoveKind.LoadToAtm, Id.generate(), Id.generate(), Money.None, 4, lastAttemptAt),
  ];
  const claimed = moves.map(
    ({ id, kind, headOfficeId, machineId, money, attempts }) =>
      new CashMove(id, kind, headOfficeId, machineId, money, attempts + 1, now),
  );
  const cashMovesService = {
    findStale: vi.fn<CashMovesService['findStale']>(async () => moves),
    claim: vi.fn<CashMovesService['claim']>(async (id) => claimed.find((move) => move.id.equals(id)) ?? null),
    run: vi.fn<CashMovesService['run']>(async () => Money.None),
  };
  const findRow = vi.fn<
    (entity: typeof CashMoveEntity, where: { id: string }) => Promise<Pick<CashMoveEntity, 'traceContext'> | null>
  >(async () => null);
  let processor: RetryCashMovesProcessor;
  let log: MockInstance<typeof Logger.log>;

  const nameOf = ({ id, kind, headOfficeId, machineId }: CashMove): string =>
    `Cash move ${id.value} (${kind}, head office ${headOfficeId.value}, machine ${machineId.value})`;

  beforeEach(async () => {
    BullModule.workerClass = EventEmitter;
    const module: TestingModule = await Test.createTestingModule({
      imports: [LoggerModule, BullModule.forRoot({ connection: {} }), BullModule.registerQueue()],
      providers: [
        RetryCashMovesProcessor,
        { provide: CashMovesService, useValue: cashMovesService },
        { provide: EntityManager, useValue: { fork: () => ({ findOne: findRow }) } },
      ],
    }).compile();
    await module.init();

    processor = module.get(RetryCashMovesProcessor);
    log = vi.spyOn(Logger, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.resetAllMocks();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe('#process', () => {
    it('should find the moves last attempted more than 30 s ago and claim them with the same limit', async () => {
      vi.useFakeTimers({ now, toFake: ['Date'] });
      cashMovesService.run.mockImplementation(async () => {
        vi.advanceTimersByTime(60_000);
        return Money.None;
      });

      await processor.process();

      const limit = new Date('2026-12-10T11:59:30.000Z');
      expect(cashMovesService.findStale.mock.calls).toStrictEqual([[limit]]);
      expect(cashMovesService.claim.mock.calls).toStrictEqual(moves.map(({ id }) => [id, limit]));
    });

    it('should claim and run every stale move, one after another, in the order they were found', async () => {
      const steps: string[] = [];
      cashMovesService.claim.mockImplementation(async (id) => {
        steps.push(`claim ${id.value}`);
        return claimed.find((move) => move.id.equals(id)) ?? null;
      });
      cashMovesService.run.mockImplementation(async (move) => {
        steps.push(`start ${move.id.value}`);
        await Promise.resolve();
        steps.push(`end ${move.id.value}`);
        return Money.None;
      });

      await processor.process();

      expect(cashMovesService.run.mock.calls).toStrictEqual(claimed.map((move) => [move]));
      expect(steps).toStrictEqual(
        moves.flatMap(({ id }) => [`claim ${id.value}`, `start ${id.value}`, `end ${id.value}`]),
      );
    });

    it('should run a move in the trace of the request that started it', async () => {
      const traceId = '0af7651916cd43dd8448eb211c80319c';
      findRow.mockResolvedValueOnce({ traceContext: { traceparent: `00-${traceId}-b7ad6b7169203331-01` } });
      const ranIn: (string | undefined)[] = [];
      cashMovesService.run.mockImplementation(async () => {
        ranIn.push(trace.getActiveSpan()?.spanContext().traceId);
        return Money.None;
      });

      await processor.process();

      expect(findRow.mock.calls).toStrictEqual(moves.map(({ id }) => [CashMoveEntity, { id: id.value }]));
      expect(ranIn).toStrictEqual([traceId, undefined, undefined]);
    });

    it('should skip a move that cannot be claimed and still run the next ones', async () => {
      const [, second, third] = claimed;
      cashMovesService.claim.mockResolvedValueOnce(null);

      await processor.process();

      expect(cashMovesService.run.mock.calls).toStrictEqual([[second], [third]]);
    });

    it('should warn about a move that failed or was abandoned, naming the move and the reason, and still run the next ones', async () => {
      const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      const [timedOut, abandoned, completed] = claimed;
      cashMovesService.run
        .mockRejectedValueOnce(new GatewayTimeoutException())
        .mockRejectedValueOnce(
          new EntityNotFoundException(`Snack machine with id ${abandoned.machineId.value} not found`),
        );

      await expect(processor.process()).resolves.toBeUndefined();

      expect(cashMovesService.run.mock.calls).toStrictEqual([[timedOut], [abandoned], [completed]]);
      expect(warn.mock.calls).toStrictEqual([
        [
          `Cash move ${timedOut.id.value} (load-to-atm, head office ${timedOut.headOfficeId.value}, machine ${timedOut.machineId.value}) failed on attempt 2: GatewayTimeoutException: Gateway Timeout`,
          'RetryCashMovesProcessor',
        ],
        [
          `Cash move ${abandoned.id.value} (unload-from-snack-machine, head office ${abandoned.headOfficeId.value}, machine ${abandoned.machineId.value}) abandoned on attempt 2: EntityNotFoundException: Snack machine with id ${abandoned.machineId.value} not found`,
          'RetryCashMovesProcessor',
        ],
      ]);
      expect(log.mock.calls).toStrictEqual([[`${nameOf(completed)} finished on attempt 5`, 'RetryCashMovesProcessor']]);
    });

    it.each<{ attempts: number; level: 'warn' | 'error'; otherLevel: 'warn' | 'error' }>([
      { attempts: 9, level: 'warn', otherLevel: 'error' },
      { attempts: 10, level: 'error', otherLevel: 'warn' },
      { attempts: 11, level: 'warn', otherLevel: 'error' },
      { attempts: 20, level: 'error', otherLevel: 'warn' },
    ])('should log a failure on attempt $attempts with the level $level', async ({ attempts, level, otherLevel }) => {
      const logged = vi.spyOn(Logger, level).mockImplementation(() => undefined);
      const notLogged = vi.spyOn(Logger, otherLevel).mockImplementation(() => undefined);
      const [{ id, kind, headOfficeId, machineId, money }] = moves;
      const move = new CashMove(id, kind, headOfficeId, machineId, money, attempts, now);
      cashMovesService.findStale.mockResolvedValueOnce([move]);
      cashMovesService.claim.mockResolvedValueOnce(move);
      cashMovesService.run.mockRejectedValueOnce(new GatewayTimeoutException());

      await processor.process();

      expect(logged.mock.calls).toStrictEqual([
        [
          `${nameOf(move)} failed on attempt ${attempts}: GatewayTimeoutException: Gateway Timeout`,
          ...(level === 'error' ? [undefined] : []),
          'RetryCashMovesProcessor',
        ],
      ]);
      expect(notLogged).not.toHaveBeenCalled();
      expect(log).not.toHaveBeenCalled();
    });

    it('should run nothing and warn about nothing when no move is stale', async () => {
      const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      cashMovesService.findStale.mockResolvedValueOnce([]);

      await processor.process();

      expect(cashMovesService.claim).not.toHaveBeenCalled();
      expect(cashMovesService.run).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
      expect(log).not.toHaveBeenCalled();
    });

    it('should finish the move in progress when the worker starts closing, and leave the others for the next run', async () => {
      const [first] = claimed;
      cashMovesService.run.mockImplementationOnce(async () => {
        processor.worker.emit('closing', 'closing queue');
        await Promise.resolve();
        return Money.None;
      });

      await processor.process();

      expect(cashMovesService.claim.mock.calls.map(([id]) => id)).toStrictEqual([first.id]);
      expect(cashMovesService.run.mock.calls).toStrictEqual([[first]]);
      expect(log.mock.calls).toStrictEqual([[`${nameOf(first)} finished on attempt 2`, 'RetryCashMovesProcessor']]);
    });

    it('should claim no move when the worker starts closing while the stale moves are looked up', async () => {
      cashMovesService.findStale.mockImplementationOnce(async () => {
        processor.worker.emit('closing', 'closing queue');
        return moves;
      });

      await processor.process();

      expect(cashMovesService.claim).not.toHaveBeenCalled();
      expect(cashMovesService.run).not.toHaveBeenCalled();
      expect(log).not.toHaveBeenCalled();
    });

    it('should reject when the stale moves cannot be found, so that the job fails', async () => {
      cashMovesService.findStale.mockRejectedValueOnce(new Error('Connection terminated unexpectedly'));

      await expect(processor.process()).rejects.toThrow('Connection terminated unexpectedly');

      expect(cashMovesService.run).not.toHaveBeenCalled();
    });

    it('should reject when claiming a move fails, so that the job fails', async () => {
      cashMovesService.claim.mockRejectedValueOnce(new Error('Connection terminated unexpectedly'));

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
          'Processing job 7 of type retry-cash-moves with data null failed with error: Connection terminated unexpectedly',
          error,
          'RetryCashMovesProcessor',
        ],
      ]);
    });
  });
});
