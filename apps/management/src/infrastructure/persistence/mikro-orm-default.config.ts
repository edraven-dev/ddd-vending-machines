import { ReflectMetadataProvider } from '@mikro-orm/decorators/legacy';
import { Migrator } from '@mikro-orm/migrations';
import type { Options } from '@mikro-orm/postgresql';
import { SeedManager } from '@mikro-orm/seeder';
import type { ConfigService } from '@vending-machines/config';
import { databaseConnection } from '@vending-machines/shared/database';
import type { ManagementEnv } from '../../config/management.env';

// Shared by the app and CLI configs.
const defaultConfig = (config: ConfigService<ManagementEnv, true>): Options => ({
  ...databaseConnection(config),
  // The legacy decorators get property types from emitted decorator metadata, which MikroORM 7 ignores by default.
  metadataProvider: ReflectMetadataProvider,
  extensions: [Migrator, SeedManager],
});

export default defaultConfig;
