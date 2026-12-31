# telemetry

The traces and metrics of the NestJS apps, built on the [OpenTelemetry SDK for Node](https://github.com/open-telemetry/opentelemetry-js). The [README of the repo](../../README.md#traces-and-metrics) describes what they contain and how to send them to a backend.

## Setting up an app

An instrumentation patches a package while it loads, so `main.ts` starts the telemetry before it loads the app:

```ts
const logger = new PinoLogger();
logCrashes(logger, stopTelemetry);
startTelemetry('atm', logger, { '@grpc/grpc-js': new GrpcInstrumentation() });

void import('./bootstrap').then(({ bootstrap }) => bootstrap(logger));
```

- **Import nothing else in `main.ts`.** A package that it loads before `startTelemetry` stays without spans, and no message says so.
- **The first argument** is the name of the service. `OTEL_SERVICE_NAME` can still change it.
- **The third argument** is what only some apps need: the name of a package and its instrumentation. `instrumentations.ts` has the ones that every app needs.
- **`TelemetryShutdown`** belongs in the `providers` of the `AppModule` and sends what is left. Only there does it run after the last request and before Postgres closes.

The app needs the packages of OpenTelemetry in its `dependencies`. The build stops without them and names the missing one.

Each app has a `start.int-spec.ts`, which builds the app, uses it and checks what a collector receives. It fails if a package is no longer patched, e.g. after an upgrade. Upgrade the packages of OpenTelemetry together, because they need matching versions.

## Adding a span or a metric

Import only `@opentelemetry/api`, and take the tracer or meter by the name of the package, e.g. `trace.getTracer('events')`. These places have spans or metrics of our own:

- `AmqpPublisher` and `AmqpConsumer` in `libs/events`: publishing and handling an event. The trace travels in the headers of the message.
- `TimeLimitedWorker` in management: a run of a job.
- `OutboxMetrics` in `libs/events` and `CashMoveMetrics` in management: the work that piles up. The SDK logs a failed measurement with its whole stack on every export, so they catch their errors and log one line instead.

Work that goes on after its request, such as an event in the outbox, keeps the trace in its row with `currentTrace` and `continueTrace` from `@vending-machines/shared/database`.

Put no values from the database and no error messages into a span, because a message of Postgres can quote a row. The log line with the same trace id has the message.

## The SDK's own messages and variables

`startTelemetry` hands the warnings and errors of the SDK to the logger of the app. While the collector can't be reached, one warning every 5 minutes says so. An app with much traffic then also logs how many spans it had to drop, about every 10 seconds. `OTEL_LOG_LEVEL` lowers the level; the SDK then also prints a few lines of plain text at the start.

The SDK reads its variables from the environment itself, so they are not in the schema of the app. If it can't start with them, the app logs an error and runs without traces, metrics and trace ids. To switch the telemetry off, leave `OTEL_EXPORTER_OTLP_ENDPOINT` empty. `OTEL_SDK_DISABLED=true` would also take the trace ids out of the log lines.

## Testing

`tools/vitest` has a helper for each kind of spec:

- `recordSpans()` starts OpenTelemetry for a spec file and returns the finished spans: `spans.getFinishedSpans()`.
- `recordGauges()` returns a function that measures the gauges once: `await measureGauges()`.
- `startApp(env, use)` runs the built app for a start spec and returns what it checked for its readiness, its exit code, its log entries, its spans and its metrics.

## Running unit tests

Run `pnpm turbo run test --filter=@vending-machines/telemetry` to execute the unit tests via [Vitest](https://vitest.dev).
