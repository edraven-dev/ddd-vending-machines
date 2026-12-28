# logger

The logging of the NestJS apps. Classes inject Nest's `Logger`, and [pino](https://getpino.io) writes the entries: one line of JSON each, or readable lines when stdout is a terminal, e.g. with `pnpm dev`.

## Logging from a class

Ask for Nest's `Logger` in the constructor. Every class gets its own, with the name of the class as its scope:

```ts
import { Injectable, Logger } from '@nestjs/common';

@Injectable()
export class SnackService {
  constructor(private readonly logger: Logger) {}

  async restock(id: string): Promise<void> {
    try {
      // …
    } catch (error) {
      this.logger.error(`Restocking snack ${id} failed`, error);
    }
  }
}
```

Pass an error as the second argument instead of putting its stack into the message.

The provider in `logger.module.ts` is the only place that says `new Logger(…)`. Other code gets its logger from there too:

- **A class with special dependencies:** let Nest create the class and provide only its dependencies with a `useFactory`, like `GrpcAtmGateway`. A logger injected into a `useFactory` has no scope.
- **Options for a library:** write a class for `useClass`, like `MikroOrmConfig` and `BullConfig`. It passes its logger on, e.g. to the queues and workers that Nest's `BullModule` creates, so these log under the name of the config class.
- **A function:** take the logger of the caller as a parameter, like `closeWithin`.

`GracefulExpressAdapter` and `logCrashes` are the exceptions. `main.ts` uses them before Nest starts, so they get the app's logger from there and pass their own name with the call.

Lint refuses static calls such as `Logger.warn(…)`, but has no rule against `new Logger(…)`.

## Entries

```json
{
  "level": "error",
  "time": "2026-12-23T13:48:38.548Z",
  "pid": 1,
  "hostname": "management-0",
  "context": "SnackService",
  "err": { "type": "Error", "message": "…", "stack": "…" },
  "msg": "Restocking snack 1 failed"
}
```

- `level` is `trace`, `debug`, `info`, `warn`, `error` or `fatal`. Nest calls the first one `verbose` and `info` `log`; `NEST_LOG_LEVEL` takes Nest's names.
- `context` is the scope. A line without a scope doesn't have it.
- `err` is the error, with its stack.
- `params` holds an object passed after the message, e.g. `{ attempt: 2 }`.

What Node prints itself stays plain text: running out of memory, an import that fails, its warnings. So does BullMQ's warning when Valkey may evict keys.

## Setting up an app

The `AppModule` imports `LoggerModule`, which is global. `main.ts` gives Nest a `PinoLogger`, so that Nest's own lines go through pino too:

```ts
const logger = new PinoLogger();
logCrashes(logger);
const app = await NestFactory.create(AppModule, { logger });
```

`logCrashes` logs an unhandled error as `fatal`, also one that stops the start after `NestFactory.create`, and then exits with code 1. Nest logs an earlier one itself, e.g. a wrong setting, as `error`. If writing to stdout fails, e.g. because the disk is full, the reason goes to stderr. The app needs `pino` and `pino-pretty` in its `dependencies`; the build stops without them.

A library may print its errors itself. BullMQ and grpc-js do, so `time-limited-bull.ts` in management and the `GrpcLogger` provider from `@vending-machines/shared/nest` pass them to a logger.

Each app has a `main.int-spec.ts`, which builds the app and runs it with settings that stop its start. The spec fails if somebody removes `logCrashes`, the `logger` option, `LoggerModule` or `GrpcLogger`.

## Testing a class that logs

Import `LoggerModule` in the testing module and spy on the static methods. `tools/vitest/logger.setup.ts` sends the calls of every logger there, with the scope last:

```ts
const error = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
// …
expect(error).toHaveBeenCalledWith('Restocking snack 1 failed', cause, 'SnackService');
```

- Without an error, `logger.error(message)` arrives as `message, undefined, scope`.
- Pass `Logger` itself to a function that takes a `LoggerService`. Its calls arrive without a scope.
- Nest logs every module it loads. A spec that expects no other `log` call creates its spy after the start, or clears it.

## Running unit tests

Run `pnpm turbo run test --filter=@vending-machines/logger` to execute the unit tests via [Vitest](https://vitest.dev).
