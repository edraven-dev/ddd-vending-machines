import { Controller, Get, Inject, ServiceUnavailableException } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import {
  HealthCheck,
  HealthCheckService,
  type HealthIndicatorFunction,
  MikroOrmHealthIndicator,
} from '@nestjs/terminus';
import { GracefulExpressAdapter } from '../http/graceful-express-adapter';
import { READINESS_INDICATORS, type ReadinessIndicator } from './readiness-indicator';

@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly database: MikroOrmHealthIndicator,
    @Inject(READINESS_INDICATORS) private readonly indicators: ReadinessIndicator[],
    private readonly adapterHost: HttpAdapterHost,
  ) {}

  @Get('live')
  @HealthCheck()
  live() {
    return this.check([]);
  }

  @Get('ready')
  @HealthCheck()
  ready() {
    return this.check([
      () => this.database.pingCheck('database'),
      ...this.indicators.map((indicator) => () => indicator.isHealthy()),
    ]);
  }

  private async check(indicators: HealthIndicatorFunction[]) {
    const { httpAdapter } = this.adapterHost;
    if (httpAdapter instanceof GracefulExpressAdapter && httpAdapter.isClosing) {
      throw new ServiceUnavailableException({ status: 'shutting_down', info: {}, error: {}, details: {} });
    }
    return this.health.check(indicators);
  }
}
