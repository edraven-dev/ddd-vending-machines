import { getQueueToken } from '@nestjs/bullmq';
import { HealthIndicatorService } from '@nestjs/terminus';
import { Test } from '@nestjs/testing';
import { PRUNE_HEAD_OFFICES_QUEUE_NAME } from '../../../infrastructure/jobs/bull.config';
import { RedisHealthIndicator } from '../../../infrastructure/jobs/redis.health';

describe('RedisHealthIndicator', () => {
  const client = { status: 'ready' };
  const queue = { getBackend: () => ({ client: Promise.resolve(client) }) };
  let indicator: RedisHealthIndicator;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      providers: [
        RedisHealthIndicator,
        HealthIndicatorService,
        { provide: getQueueToken(PRUNE_HEAD_OFFICES_QUEUE_NAME), useValue: queue },
      ],
    }).compile();

    indicator = module.get<RedisHealthIndicator>(RedisHealthIndicator);
  });

  afterEach(() => {
    client.status = 'ready';
  });

  describe('#isHealthy', () => {
    it('should be up while the queue connection is ready', async () => {
      await expect(indicator.isHealthy()).resolves.toEqual({
        redis: { status: 'up', responseTime: expect.any(Number) },
      });
    });

    it('should be down while the queue connection is not ready', async () => {
      client.status = 'reconnecting';

      await expect(indicator.isHealthy()).resolves.toEqual({
        redis: { status: 'down', message: 'Redis connection is reconnecting', responseTime: expect.any(Number) },
      });
    });
  });
});
