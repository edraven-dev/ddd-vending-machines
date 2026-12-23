import { RegisterQueueOptions, RegisterQueueOptionsFactory, SharedBullConfigurationFactory } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@vending-machines/config';
import { QueueOptions } from 'bullmq';
import type { ManagementEnv } from '../../config/management.env';
import type { TimeLimitedWorkerOptions } from './time-limited-bull';

export const PRUNE_HEAD_OFFICES_QUEUE_NAME = 'prune-head-offices-queue';
export const PRUNE_INBOX_QUEUE_NAME = 'prune-inbox-queue';
export const RETRY_CASH_MOVES_QUEUE_NAME = 'retry-cash-moves-queue';

@Injectable()
export class BullConfig implements SharedBullConfigurationFactory, RegisterQueueOptionsFactory {
  constructor(private readonly config: ConfigService<ManagementEnv, true>) {}

  createSharedConfiguration(): QueueOptions {
    return {
      connection: {
        host: this.config.get('REDIS_HOST', { infer: true }),
        port: this.config.get('REDIS_PORT', { infer: true }),
      },
    };
  }

  createRegisterQueueOptions(): RegisterQueueOptions {
    const defaultWorkerOptions: Omit<TimeLimitedWorkerOptions, 'connection'> = {
      drainTimeoutMs: this.config.get('JOB_DRAIN_TIMEOUT_MS', { infer: true }),
    };

    return {
      defaultJobOptions: {
        removeOnComplete: 1000,
        removeOnFail: 5000,
      },
      defaultWorkerOptions,
    };
  }
}
