# health

[Terminus](https://docs.nestjs.com/reliability/terminus) health checks for Kubernetes probes. An app imports `HealthModule.forRoot(indicators)`, which serves two routes:

- `GET /api/health/live` runs no checks, so it fails only when the process can't answer or is shutting down.
- `GET /api/health/ready` asks every indicator. It answers 503 with the reason when one of them is not ready.

Both answer 503 as soon as the app closes, as long as the app uses the `GracefulExpressAdapter` from `@vending-machines/shared/http`.

An indicator is a provider that implements `ReadinessIndicator`, e.g. `DatabaseHealthIndicator` from this lib, which pings Postgres, or `AmqpHealthIndicator` from `@vending-machines/events/amqp`.

## Running unit tests

Run `pnpm turbo run test --filter=@vending-machines/health` to execute the unit tests via [Vitest](https://vitest.dev).
