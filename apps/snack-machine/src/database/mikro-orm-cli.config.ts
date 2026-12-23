import './load-env';
import { defineConfig } from '@mikro-orm/postgresql';
import { ConfigService } from '@vending-machines/config';
import { OutboxEntity } from '@vending-machines/events/outbox';
import { type SnackMachineEnv, snackMachineEnv } from '../config/snack-machine.env';
import defaultConfig from './mikro-orm-default.config';

export default defineConfig({
  ...defaultConfig(new ConfigService<SnackMachineEnv, true>(snackMachineEnv.parse(process.env))),
  debug: true,
  baseDir: import.meta.dirname,
  discovery: { warnWhenNoEntities: false },
  entities: ['.', OutboxEntity],
  entitiesTs: ['../app/**/*.entity.ts', OutboxEntity],
  migrations: {
    snapshotName: '.snapshot-vending_machines_snack',
    fileName: (timestamp: string, name?: string) => {
      if (!name) {
        throw new Error('Please specify migration name!');
      }
      return `Migration${timestamp}_${name}`;
    },
  },
  preferTs: true,
});
