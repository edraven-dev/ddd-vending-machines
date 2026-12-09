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
    const reasons = this.amqpService.readiness();
    return reasons.length === 0 ? indicator.up() : indicator.down(reasons.join('; '));
  }
}
