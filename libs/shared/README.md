# shared

## Entry points

- `@vending-machines/shared`: the domain building blocks (`Entity`, `AggregateRoot`, `Id`, `Money`). The domain of the apps imports them, so they need no framework.
- `@vending-machines/shared/application`: what the use cases need beyond the domain, i.e. the `UnitOfWork` port, `EntityNotFoundException` and `found`, which throws it for what a repository didn't find. It needs no framework either.
- `@vending-machines/shared/nest`: the Nest helpers (`connectGrpcMicroservice`, `startHybridApp`, the exception filters, `LoggerMiddleware`, `GrpcLogger` and `MoneyDto`). `connectGrpcMicroservice` also marks the span of a call as failed if its deadline has passed or an unexpected error ended it. `LoggerMiddleware` and `GrpcLogger` need the `LoggerModule` from `@vending-machines/logger`. An app that uses gRPC has `GrpcLogger` in its providers; without it, grpc-js prints its errors with `console.error`.
- `@vending-machines/shared/database`: the MikroORM options that every app with a database has, `MoneyEmbeddable` for its entities, `UnitOfWorkProvider` for the providers and exports of its `DatabaseModule`, and its migrations at startup.
  - `databaseConnection(config)`: the server, the user and the database. With `NODE_ENV=test` that is `<DB_NAME>_test`, because the integration tests empty it.
  - `databaseLimits(config, logger)`: the Postgres time limits for `driverOptions`, including 1 s for closing the connection pool. The logger warns when closing takes longer. It also closes a connection that has been silent for 30 s longer than the transaction limit.
  - `runMigrations(orm)`: applies the pending migrations without the statement and transaction limits, and without the one for silent connections.
  - `currentTrace()` and `continueTrace(traceContext, work)`: for work that goes on after its request. Store the first in a column of type `jsonb`, and run the work with the second later.
- `@vending-machines/shared/http`: `GracefulExpressAdapter`, which tells clients to leave their keep-alive connections when the app closes and lets the requests in flight finish. It takes the app's logger.
- `@vending-machines/shared/shutdown`: `closeWithin(limitMs, closing, target, logger)`, which waits until something has closed. After the limit it logs a warning and stops waiting.

event-store uses only `/database`, `/http` and `/shutdown`, and declares neither gRPC, Swagger, `currency.js` nor `tiny-types` as a dependency. So the files behind these three import neither the root nor `/nest`; the build of event-store fails if one does. event-streams uses only `/http` and `/shutdown` and has no MikroORM, so its build fails if one of those two imports `/database`.

## Running unit tests

Run `pnpm turbo run test --filter=@vending-machines/shared` to execute the unit tests via [Vitest](https://vitest.dev).
