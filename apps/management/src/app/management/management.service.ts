import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@vending-machines/config';
import { Queue } from 'bullmq';
import type { ManagementEnv } from '../../config/management.env';
import {
  PRUNE_HEAD_OFFICES_QUEUE_NAME,
  PRUNE_INBOX_QUEUE_NAME,
  RETRY_CASH_MOVES_QUEUE_NAME,
} from '../config/bull.config';

const CHECK_INTERVAL_MS = 60_000;

interface ScheduledJob {
  readonly queue: Queue;
  readonly name: string;
  readonly pattern: string;
}

const schedulerIdOf = ({ name }: ScheduledJob): string => `${name}-job`;

@Injectable()
export class ManagementService implements OnModuleInit, OnModuleDestroy {
  private stopped = false;
  private checkTimer: NodeJS.Timeout | undefined;

  constructor(
    @InjectQueue(PRUNE_HEAD_OFFICES_QUEUE_NAME) private readonly pruneHeadOfficesQueue: Queue,
    @InjectQueue(PRUNE_INBOX_QUEUE_NAME) private readonly pruneInboxQueue: Queue,
    @InjectQueue(RETRY_CASH_MOVES_QUEUE_NAME) private readonly retryCashMovesQueue: Queue,
    private readonly config: ConfigService<ManagementEnv, true>,
  ) {}

  async onModuleInit(): Promise<void> {
    for (const job of this.scheduledJobs()) {
      await this.schedule(job);
    }
    this.checkSchedulesLater();
  }

  onModuleDestroy(): void {
    this.stopped = true;
    clearTimeout(this.checkTimer);
  }

  private scheduledJobs(): ScheduledJob[] {
    return [
      {
        queue: this.pruneHeadOfficesQueue,
        name: 'prune-head-offices',
        pattern: this.config.get('PRUNE_HEAD_OFFICES_CRON', { infer: true }),
      },
      {
        queue: this.pruneInboxQueue,
        name: 'prune-inbox',
        pattern: this.config.get('PRUNE_INBOX_CRON', { infer: true }),
      },
      {
        queue: this.retryCashMovesQueue,
        name: 'retry-cash-moves',
        pattern: this.config.get('RETRY_CASH_MOVES_CRON', { infer: true }),
      },
    ];
  }

  private async schedule(job: ScheduledJob): Promise<void> {
    await job.queue.upsertJobScheduler(schedulerIdOf(job), { pattern: job.pattern }, { name: job.name, data: null });
  }

  private checkSchedulesLater(): void {
    if (this.stopped) {
      return;
    }
    this.checkTimer = setTimeout(() => void this.checkSchedules(), CHECK_INTERVAL_MS);
    this.checkTimer.unref();
  }

  private async checkSchedules(): Promise<void> {
    await Promise.all(this.scheduledJobs().map((job) => this.recreateLostSchedule(job)));
    this.checkSchedulesLater();
  }

  private async recreateLostSchedule(job: ScheduledJob): Promise<void> {
    try {
      if (await job.queue.getJobScheduler(schedulerIdOf(job))) {
        return;
      }
      await this.schedule(job);
      Logger.warn(
        `The schedule of the ${job.name} job was missing in Redis and was created again`,
        ManagementService.name,
      );
    } catch (error) {
      if (!this.stopped) {
        Logger.warn(`Checking the schedule of the ${job.name} job failed: ${String(error)}`, ManagementService.name);
      }
    }
  }
}
