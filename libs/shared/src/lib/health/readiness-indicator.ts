import type { HealthIndicatorResult } from '@nestjs/terminus';

export const READINESS_INDICATORS = Symbol('READINESS_INDICATORS');

export interface ReadinessIndicator {
  isHealthy(): HealthIndicatorResult | PromiseLike<HealthIndicatorResult>;
}
