import { RegisterQueueOptionsFactory, SharedBullConfigurationFactory } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@vending-machines/config';
import { QueueOptions } from 'bullmq';
import type { ManagementEnv } from '../../config/management.env';
import type { TimeLimitedQueueOptions } from './time-limited-bull';

export const PRUNE_HEAD_OFFICES_QUEUE_NAME = 'prune-head-offices-queue';
export const PRUNE_INBOX_QUEUE_NAME = 'prune-inbox-queue';
export const RETRY_CASH_MOVES_QUEUE_NAME = 'retry-cash-moves-queue';

@Injectable()
export class BullConfig implements SharedBullConfigurationFactory, RegisterQueueOptionsFactory {
  constructor(
    private readonly config: ConfigService<ManagementEnv, true>,
    private readonly logger: Logger,
  ) {}

  createSharedConfiguration(): QueueOptions {
    return {
      connection: {
        host: this.config.get('REDIS_HOST', { infer: true }),
        port: this.config.get('REDIS_PORT', { infer: true }),
        // The integration specs run jobs, so these are never the ones of the app
        db: this.config.get('NODE_ENV', { infer: true }) === 'test' ? 1 : 0,
        // Closes a connection that has died in silence. BullMQ waits for a job for 10 s at most
        socketTimeout: 15_000,
      },
    };
  }

  createRegisterQueueOptions(): Omit<TimeLimitedQueueOptions, 'connection'> {
    return {
      logger: this.logger,
      defaultJobOptions: {
        removeOnComplete: 1000,
        removeOnFail: 5000,
      },
      defaultWorkerOptions: {
        logger: this.logger,
        drainTimeoutMs: this.config.get('JOB_DRAIN_TIMEOUT_MS', { infer: true }),
      },
    };
  }
}
