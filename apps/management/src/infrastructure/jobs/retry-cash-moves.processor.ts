import { EntityManager } from '@mikro-orm/core';
import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { EntityNotFoundException } from '@vending-machines/shared/application';
import { continueTrace, type TraceContext } from '@vending-machines/shared/database';
import type { Job } from 'bullmq';
import { CashMovesService } from '../../application/cash-moves.service';
import type { CashMove } from '../../domain/cash-move';
import CashMoveEntity from '../persistence/cash-move.entity';
import { RETRY_CASH_MOVES_QUEUE_NAME } from './bull.config';

const RETRY_AFTER_MS = 30_000;
const ATTEMPTS_PER_ERROR = 10;

@Processor(RETRY_CASH_MOVES_QUEUE_NAME)
export class RetryCashMovesProcessor extends WorkerHost {
  private closing = false;

  constructor(
    private readonly cashMovesService: CashMovesService,
    private readonly em: EntityManager,
    private readonly logger: Logger,
  ) {
    super();
  }

  async process(): Promise<void> {
    const before = new Date(Date.now() - RETRY_AFTER_MS);

    for (const { id } of await this.cashMovesService.findStale(before)) {
      if (this.closing) {
        return;
      }
      const move = await this.cashMovesService.claim(id, before);
      if (move) {
        await continueTrace(await this.traceOf(move), () => this.retry(move));
      }
    }
  }

  @OnWorkerEvent('closing')
  onClosing(): void {
    this.closing = true;
  }

  @OnWorkerEvent('failed')
  onFailed(job: Pick<Job, 'id' | 'name' | 'data'>, error: Error): void {
    this.logger.error(
      `Processing job ${job.id} of type ${job.name} with data ${JSON.stringify(job.data)} failed with error: ${error.message}`,
      error,
    );
  }

  /** The trace of the request that started the move, so that every attempt is in it. */
  private async traceOf({ id }: CashMove): Promise<TraceContext | null | undefined> {
    // Forked, because a job has no request context
    const row = await this.em.fork().findOne(CashMoveEntity, { id: id.value });
    return row?.traceContext;
  }

  private async retry(move: CashMove): Promise<void> {
    const { id, kind, headOfficeId, machineId, attempts } = move;
    const name = `Cash move ${id.value} (${kind}, head office ${headOfficeId.value}, machine ${machineId.value})`;

    try {
      await this.cashMovesService.run(move);
      this.logger.log(`${name} finished on attempt ${attempts}`);
    } catch (error) {
      const outcome = error instanceof EntityNotFoundException ? 'abandoned' : 'failed';
      const message = `${name} ${outcome} on attempt ${attempts}: ${String(error)}`;
      if (attempts % ATTEMPTS_PER_ERROR === 0) {
        this.logger.error(message);
      } else {
        this.logger.warn(message);
      }
    }
  }
}
