import { HealthIndicatorService } from '@nestjs/terminus';
import { Test } from '@nestjs/testing';
import { AmqpHealthIndicator } from '../lib/amqp/amqp.health';
import { AmqpService } from '../lib/amqp/amqp.service';

describe('AmqpHealthIndicator', () => {
  const amqpService = { readiness: vi.fn<AmqpService['readiness']>(() => []) };
  let indicator: AmqpHealthIndicator;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      providers: [AmqpHealthIndicator, HealthIndicatorService, { provide: AmqpService, useValue: amqpService }],
    }).compile();

    indicator = module.get(AmqpHealthIndicator);
  });

  describe('#isHealthy', () => {
    it('should be up while the publisher and every subscription are ready', () => {
      expect(indicator.isHealthy()).toStrictEqual({ rabbitmq: { status: 'up' } });
    });

    it('should be down with every reason the publisher or a subscription is not ready', () => {
      amqpService.readiness.mockReturnValueOnce([
        'publisher: blocked by the broker (low on memory)',
        "q.first: PRECONDITION_FAILED - inequivalent arg 'x-delivery-limit'",
      ]);

      expect(indicator.isHealthy()).toStrictEqual({
        rabbitmq: {
          status: 'down',
          message:
            "publisher: blocked by the broker (low on memory); q.first: PRECONDITION_FAILED - inequivalent arg 'x-delivery-limit'",
        },
      });
    });
  });
});
