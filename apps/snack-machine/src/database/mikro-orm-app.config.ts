import { LoadStrategy, type MigrationObject } from '@mikro-orm/core';
import { defineConfig } from '@mikro-orm/postgresql';
import { SqlHighlighter } from '@mikro-orm/sql-highlighter';
import type { ConfigService } from '@vending-machines/config';
import { databaseLimits } from '@vending-machines/shared/database';
import { basename } from 'node:path';
import type { SnackMachineEnv } from '../config/snack-machine.env';
import defaultConfig from './mikro-orm-default.config';

const migrations = import.meta.glob<Record<string, MigrationObject['class']>>('./migrations/Migration*.ts', {
  eager: true,
});
const migrationsList: MigrationObject[] = Object.keys(migrations)
  .sort()
  .map((path) => ({ name: basename(path, '.ts'), class: Object.values(migrations[path])[0] }));

const appConfig = (config: ConfigService<SnackMachineEnv, true>) =>
  defineConfig({
    ...defaultConfig(config),
    debug: config.get('NODE_ENV', { infer: true }) === 'development',
    discovery: { warnWhenNoEntities: false },
    driverOptions: databaseLimits(config),
    loadStrategy: LoadStrategy.JOINED,
    highlighter: new SqlHighlighter(),
    migrations: { migrationsList, snapshot: false },
  });

export default appConfig;
