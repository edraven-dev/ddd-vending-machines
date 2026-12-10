import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';
import { RETRY_CASH_MOVES_QUEUE_NAME } from '../config/bull.config';
import { CashMovesService } from './cash-moves.service';

const RETRY_AFTER_MS = 30_000;

@Processor(RETRY_CASH_MOVES_QUEUE_NAME)
export class RetryCashMovesProcessor extends WorkerHost {
  constructor(private readonly cashMovesService: CashMovesService) {
    super();
  }

  async process(): Promise<void> {
    const moves = await this.cashMovesService.findStale(new Date(Date.now() - RETRY_AFTER_MS));

    for (const move of moves) {
      try {
        await this.cashMovesService.run(move);
      } catch (error) {
        Logger.warn(`Cash move ${move.id.value} failed: ${String(error)}`, this.constructor.name);
      }
    }
  }

  @OnWorkerEvent('failed')
  onFailed(job: Pick<Job, 'id' | 'name' | 'data'>, error: Error): void {
    Logger.error(
      `Processing job ${job.id} of type ${job.name} with data ${JSON.stringify(
        job.data,
      )} failed with error: ${error.message}\n${error.stack}`,
      this.constructor.name,
    );
  }
}
