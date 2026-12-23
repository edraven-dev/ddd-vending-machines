# shared

## Entry points

- `@vending-machines/shared`: the domain building blocks (`Entity`, `AggregateRoot`, `Id`, `Money`) and the Nest helpers (`connectGrpcMicroservice`, `startHybridApp`, the exception filters, `LoggerMiddleware` and `GrpcLogger`). `LoggerMiddleware` and `GrpcLogger` need the `LoggerModule` from `@vending-machines/logger`. An app that serves gRPC has `GrpcLogger` in its providers; without it, grpc-js prints its errors with `console.error`.
- `@vending-machines/shared/database`: the MikroORM options that every app has, and its migrations at startup.
  - `databaseConnection(config)`: the server, the user and the database. With `NODE_ENV=test` that is `<DB_NAME>_test`, because the integration tests empty it.
  - `databaseLimits(config, logger)`: the Postgres time limits for `driverOptions`, including 1 s for closing the connection pool. The logger warns when closing takes longer.
  - `runMigrations(orm)`: applies the pending migrations without the statement and transaction limits.
- `@vending-machines/shared/http`: `GracefulExpressAdapter`, which tells clients to leave their keep-alive connections when the app closes and lets the requests in flight finish. It takes the app's logger.
- `@vending-machines/shared/shutdown`: `closeWithin(limitMs, closing, target, logger)`, which waits until something has closed. After the limit it logs a warning and stops waiting.

The subpaths keep event-store, which imports nothing else from this package, free of the root's dependencies (gRPC, Swagger).

## Running unit tests

Run `pnpm turbo run test --filter=@vending-machines/shared` to execute the unit tests via [Vitest](https://vitest.dev).
