import { Injectable } from '@nestjs/common';
import { MikroOrmHealthIndicator } from '@nestjs/terminus';
import type { ReadinessIndicator } from './readiness-indicator';

@Injectable()
export class DatabaseHealthIndicator implements ReadinessIndicator {
  constructor(private readonly mikroOrm: MikroOrmHealthIndicator) {}

  isHealthy() {
    return this.mikroOrm.pingCheck('database');
  }
}
