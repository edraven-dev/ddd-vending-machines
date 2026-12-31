import { z } from 'zod';
import { amqpUrl, atLeast, milliseconds, port } from './rules';

const envWithoutDatabase = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('production'),
  PORT: port.default(3_000),
  HTTP_DRAIN_TIMEOUT_MS: milliseconds.default(10_000),
  RABBITMQ_URL: amqpUrl.default('amqp://rabbitmq:rabbitmq@localhost:5672'),
});

const sharedEnv = (databaseName: string) =>
  envWithoutDatabase
    .extend({
      DB_HOST: z.string().default('localhost'),
      DB_PORT: port.default(5_432),
      DB_USER: z.string().default('postgres'),
      DB_PASSWORD: z.string().default('postgres'),
      DB_NAME: z.string().default(databaseName),
      DB_POOL_TIMEOUT_MS: milliseconds.default(3_000),
      DB_LOCK_TIMEOUT_MS: milliseconds.default(3_000),
      DB_STATEMENT_TIMEOUT_MS: milliseconds.default(5_000),
      DB_TRANSACTION_TIMEOUT_MS: milliseconds.default(6_000),
    })
    .check(
      atLeast('DB_STATEMENT_TIMEOUT_MS', ['DB_LOCK_TIMEOUT_MS'], 1),
      atLeast('DB_TRANSACTION_TIMEOUT_MS', ['DB_STATEMENT_TIMEOUT_MS'], 1),
      atLeast('HTTP_DRAIN_TIMEOUT_MS', ['DB_POOL_TIMEOUT_MS', 'DB_TRANSACTION_TIMEOUT_MS'], 1_000),
    );

export type SharedEnv = z.output<ReturnType<typeof sharedEnv>>;

const withoutEmpty = (env: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ''));

/** The schema of an app's variables: the ones they share, plus its own. An empty variable counts as unset. */
export const defineEnv = <T extends z.ZodRawShape>(databaseName: string, variables: T) =>
  z.preprocess(withoutEmpty, sharedEnv(databaseName).extend(variables));

export const defineEnvWithoutDatabase = <T extends z.ZodRawShape>(variables: T) =>
  z.preprocess(withoutEmpty, envWithoutDatabase.extend(variables));
