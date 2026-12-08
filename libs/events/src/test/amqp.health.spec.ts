import { HealthIndicatorService } from '@nestjs/terminus';
import { Test } from '@nestjs/testing';
import type { AmqpConnectionManager } from 'amqp-connection-manager';
import { AmqpHealthIndicator } from '../lib/amqp/amqp.health';
import { AmqpService } from '../lib/amqp/amqp.service';

describe('AmqpHealthIndicator', () => {
  const connection = { isConnected: vi.fn<AmqpConnectionManager['isConnected']>(() => true) };
  const amqpService: { connection?: typeof connection } = { connection };
  let indicator: AmqpHealthIndicator;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      providers: [AmqpHealthIndicator, HealthIndicatorService, { provide: AmqpService, useValue: amqpService }],
    }).compile();

    indicator = module.get<AmqpHealthIndicator>(AmqpHealthIndicator);
  });

  afterEach(() => {
    amqpService.connection = connection;
  });

  describe('#isHealthy', () => {
    it('should be up while connected to RabbitMQ', () => {
      expect(indicator.isHealthy()).toEqual({ rabbitmq: { status: 'up' } });
    });

    it('should be down when the connection to RabbitMQ is lost', () => {
      connection.isConnected.mockReturnValueOnce(false);

      expect(indicator.isHealthy()).toEqual({ rabbitmq: { status: 'down', message: 'Not connected to RabbitMQ' } });
    });

    it('should be down before the connection to RabbitMQ is created', () => {
      amqpService.connection = undefined;

      expect(indicator.isHealthy()).toEqual({ rabbitmq: { status: 'down', message: 'Not connected to RabbitMQ' } });
    });
  });
});
