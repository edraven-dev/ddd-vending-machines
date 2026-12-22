import { LoadStrategy, type MigrationObject } from '@mikro-orm/core';
import { defineConfig } from '@mikro-orm/postgresql';
import { SqlHighlighter } from '@mikro-orm/sql-highlighter';
import { databaseLimitsFromEnv } from '@vending-machines/shared/database';
import { basename } from 'node:path';
import defaultConfig from './mikro-orm-default.config';

const migrations = import.meta.glob<Record<string, MigrationObject['class']>>('./migrations/Migration*.ts', {
  eager: true,
});
const migrationsList: MigrationObject[] = Object.keys(migrations)
  .sort()
  .map((path) => ({ name: basename(path, '.ts'), class: Object.values(migrations[path])[0] }));

export default defineConfig({
  ...defaultConfig,
  debug: process.env.NODE_ENV === 'development',
  discovery: { warnWhenNoEntities: false },
  driverOptions: databaseLimitsFromEnv(),
  loadStrategy: LoadStrategy.JOINED,
  highlighter: new SqlHighlighter(),
  migrations: { migrationsList, snapshot: false },
});
