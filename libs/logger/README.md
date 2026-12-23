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

Nest injects nothing into code that it doesn't create:

- A class makes its own logger, e.g. `new Logger(AmqpConsumer.name)`. So does a class that a `useFactory` builds, because an injected logger has no scope there.
- A function takes the logger of its caller as a parameter, like `closeWithin`.

Lint refuses static calls such as `Logger.warn(…)`.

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

A library may print its errors itself. BullMQ and grpc-js do, so `time-limited-bull.ts` in management and `connectGrpcMicroservice` pass them to a logger.

## Testing a class that logs

Import `LoggerModule` in the testing module and spy on the static methods. `tools/vitest/logger.setup.ts` sends the calls of every logger there, with the scope last:

```ts
const error = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
// …
expect(error).toHaveBeenCalledWith('Restocking snack 1 failed', cause, 'SnackService');
```

- Without an error, `logger.error(message)` arrives as `message, undefined, scope`.
- Nest logs every module it loads. A spec that expects no other `log` call creates its spy after the start, or clears it.

## Running unit tests

Run `pnpm turbo run test --filter=@vending-machines/logger` to execute the unit tests via [Vitest](https://vitest.dev).
