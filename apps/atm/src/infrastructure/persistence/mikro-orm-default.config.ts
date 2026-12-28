import { ReflectMetadataProvider } from '@mikro-orm/decorators/legacy';
import { Migrator } from '@mikro-orm/migrations';
import type { Options } from '@mikro-orm/postgresql';
import { SeedManager } from '@mikro-orm/seeder';
import type { ConfigService } from '@vending-machines/config';
import { databaseConnection } from '@vending-machines/shared/database';
import type { AtmEnv } from '../../config/atm.env';

const defaultConfig = (config: ConfigService<AtmEnv, true>): Options => ({
  ...databaseConnection(config),
  metadataProvider: ReflectMetadataProvider,
  extensions: [Migrator, SeedManager],
});

export default defaultConfig;
