# config

The settings of the NestJS apps, built on [Nest's `ConfigModule`](https://docs.nestjs.com/techniques/configuration) and [zod](https://zod.dev). Each app declares its environment variables in one schema. If a value is invalid, the app doesn't start: before it connects to anything, it logs every problem in one entry, without the values, and exits with code 1.

An unset or empty variable gets its default, so no app stops because a variable is missing.

## Adding a setting

Add the variable with its default to the schema of the app, `apps/<app>/src/config/<app>.env.ts`, and its name to `.env.example`:

```ts
export const atmEnv = defineEnv('vending_machines_atm', {
  GRPC_URL: hostAndPort.default('localhost:40051'),
});
```

`defineEnv` adds the variables that the apps share, e.g. `PORT` and `DB_HOST`. Its first argument is the default of `DB_NAME`. An app without a database uses `defineEnvWithoutDatabase`, which takes only the variables of the app and adds no `DB_*`.

The lib has rules for the usual kinds of values: `positiveInteger`, `port`, `milliseconds`, `hostAndPort` and `amqpUrl`. Any other zod schema works too.

## Reading a setting

Inject the service with the type of the app's schema, so that a misspelled name doesn't compile, and pass `{ infer: true }`, because the value is `any` without it:

```ts
constructor(private readonly config: ConfigService<AtmEnv, true>) {}

this.config.get('GRPC_URL', { infer: true });
```

Lint refuses `process.env`. Code that runs outside Nest, such as the MikroORM CLI configs, parses it with the schema instead and is listed as an exception in `.oxlintrc.json`.

The schema doesn't have `NEST_LOG_LEVEL` and the `OTEL_*` variables. Nest and OpenTelemetry read those themselves, and a wrong one doesn't stop the app.

A test imports `ConfigModule.forRoot(atmEnv)`, or provides `new ConfigService<AtmEnv, true>({ … })` with every value the tested code reads, because that one knows no defaults.

## Relating limits

`atLeast` requires a limit to leave room for others. This one refuses a `JOB_DRAIN_TIMEOUT_MS` below `GRPC_DEADLINE_MS` + 1000:

```ts
export const managementEnv = defineEnv('vending_machines_management', {
  // …
}).check(atLeast('JOB_DRAIN_TIMEOUT_MS', ['GRPC_DEADLINE_MS'], 1_000));
```

The defaults have to fit together too.

## Running unit tests

Run `pnpm turbo run test --filter=@vending-machines/config` to execute the unit tests via [Vitest](https://vitest.dev).
