# shared

## Entry points

- `@vending-machines/shared`: the domain building blocks (`Entity`, `AggregateRoot`, `Id`, `Money`) and the Nest helpers (`connectGrpcMicroservice`, `startHybridApp`, the exception filters, `LoggerMiddleware`).
- `@vending-machines/shared/database`: `databaseLimitsFromEnv()`, the Postgres time limits for `driverOptions`, including 1 s for closing the connection pool, and `runMigrations(orm)`, which applies the pending migrations without the statement and transaction limits.
- `@vending-machines/shared/env`: `positiveIntegerFromEnv(name, fallback)`. An unset or empty variable gives the fallback; anything but a positive integer stops the app from starting.
- `@vending-machines/shared/health`: `HealthModule.forRoot(indicators)`, which serves `/api/health/live` and `/api/health/ready`.
- `@vending-machines/shared/http`: `GracefulExpressAdapter`, which tells clients to leave their keep-alive connections when the app closes and lets the requests in flight finish.
- `@vending-machines/shared/shutdown`: `closeWithin(limitMs, closing, target, context)`, which waits until something has closed. After the limit it logs a warning and stops waiting.

The subpaths keep event-store, which imports nothing else from this package, free of the root's dependencies (gRPC, Swagger, CQRS).

## Running unit tests

Run `pnpm turbo run test --filter=@vending-machines/shared` to execute the unit tests via [Vitest](https://vitest.dev).
