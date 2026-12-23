import { LoadStrategy, type MigrationObject } from '@mikro-orm/core';
import type { MikroOrmModuleOptions, MikroOrmOptionsFactory } from '@mikro-orm/nestjs';
import { defineConfig } from '@mikro-orm/postgresql';
import { SqlHighlighter } from '@mikro-orm/sql-highlighter';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@vending-machines/config';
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

@Injectable()
export class MikroOrmConfig implements MikroOrmOptionsFactory {
  constructor(
    private readonly config: ConfigService<SnackMachineEnv, true>,
    private readonly logger: Logger,
  ) {}

  createMikroOrmOptions(): MikroOrmModuleOptions {
    return {
      ...defineConfig({
        ...defaultConfig(this.config),
        debug: this.config.get('NODE_ENV', { infer: true }) === 'development',
        discovery: { warnWhenNoEntities: false },
        driverOptions: databaseLimits(this.config, this.logger),
        loadStrategy: LoadStrategy.JOINED,
        highlighter: new SqlHighlighter(),
        migrations: { migrationsList, snapshot: false },
      }),
      autoLoadEntities: true,
    };
  }
}
