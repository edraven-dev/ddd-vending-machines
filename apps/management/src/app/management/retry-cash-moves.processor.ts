import { OnWorkerEvent, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, NotFoundException } from '@nestjs/common';
import type { Job } from 'bullmq';
import { RETRY_CASH_MOVES_QUEUE_NAME } from '../config/bull.config';
import type { CashMove } from './cash-move';
import { CashMovesService } from './cash-moves.service';

const RETRY_AFTER_MS = 30_000;
const ATTEMPTS_PER_ERROR = 10;

@Processor(RETRY_CASH_MOVES_QUEUE_NAME)
export class RetryCashMovesProcessor extends WorkerHost {
  private closing = false;

  constructor(private readonly cashMovesService: CashMovesService) {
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
        await this.retry(move);
      }
    }
  }

  @OnWorkerEvent('closing')
  onClosing(): void {
    this.closing = true;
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

  private async retry(move: CashMove): Promise<void> {
    const { id, kind, headOfficeId, machineId, attempts } = move;
    const name = `Cash move ${id.value} (${kind}, head office ${headOfficeId.value}, machine ${machineId.value})`;

    try {
      await this.cashMovesService.run(move);
      Logger.log(`${name} finished on attempt ${attempts}`, this.constructor.name);
    } catch (error) {
      const outcome = error instanceof NotFoundException ? 'abandoned' : 'failed';
      const message = `${name} ${outcome} on attempt ${attempts}: ${String(error)}`;
      if (attempts % ATTEMPTS_PER_ERROR === 0) {
        Logger.error(message, this.constructor.name);
      } else {
        Logger.warn(message, this.constructor.name);
      }
    }
  }
}
