import { ReflectMetadataProvider } from '@mikro-orm/decorators/legacy';
import { defineConfig, MikroORM, type Options } from '@mikro-orm/postgresql';
import { databaseConnection } from '@vending-machines/shared/database';
import { config } from './env';

// Not from NODE_ENV like in the apps: Vitest's global setup, which creates the database, doesn't see `test.env`
const TEST_DATABASE = 'vending_machines_events_test';

export const databaseOptions = (overrides: Options = {}): Options =>
  defineConfig({
    ...databaseConnection(config),
    dbName: TEST_DATABASE,
    metadataProvider: ReflectMetadataProvider,
    ...overrides,
  });

export const waitForDatabase = async (deadline: number): Promise<void> => {
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const orm = await MikroORM.init(databaseOptions({ discovery: { warnWhenNoEntities: false } }));
      try {
        await orm.schema.ensureDatabase();
      } finally {
        await orm.close();
      }
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
  }
  throw new Error(
    'PostgreSQL is not reachable: start it with `docker compose up -d` or set DB_HOST, DB_PORT, DB_USER and DB_PASSWORD',
    { cause: lastError },
  );
};
