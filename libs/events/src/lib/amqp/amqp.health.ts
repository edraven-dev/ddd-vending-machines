import { Injectable } from '@nestjs/common';
import { HealthIndicatorService } from '@nestjs/terminus';
import type { ReadinessIndicator } from '@vending-machines/shared/health';
import { AmqpService } from './amqp.service';

@Injectable()
export class AmqpHealthIndicator implements ReadinessIndicator {
  constructor(
    private readonly healthIndicatorService: HealthIndicatorService,
    private readonly amqpService: AmqpService,
  ) {}

  isHealthy() {
    const indicator = this.healthIndicatorService.check('rabbitmq');
    return this.amqpService.connection?.isConnected() ? indicator.up() : indicator.down('Not connected to RabbitMQ');
  }
}
