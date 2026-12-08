import { getQueueToken } from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { HealthIndicatorService } from '@nestjs/terminus';
import type { ReadinessIndicator } from '@vending-machines/shared/health';
import type { Queue } from 'bullmq';
import { PRUNE_HEAD_OFFICES_QUEUE_NAME } from '../config/bull.config';

@Injectable()
export class RedisHealthIndicator implements ReadinessIndicator {
  constructor(
    private readonly healthIndicatorService: HealthIndicatorService,
    private readonly moduleRef: ModuleRef,
  ) {}

  isHealthy() {
    return this.healthIndicatorService
      .check('redis')
      .attempt(async () => {
        const queue = this.moduleRef.get<Queue>(getQueueToken(PRUNE_HEAD_OFFICES_QUEUE_NAME), { strict: false });
        const { status } = await queue.getBackend().client;
        if (status !== 'ready') {
          throw new Error(`Redis connection is ${status}`);
        }
      })
      .withTimeout(1000);
  }
}
