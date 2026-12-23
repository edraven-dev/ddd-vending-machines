import './load-env';
import { defineConfig } from '@mikro-orm/postgresql';
import { ConfigService } from '@vending-machines/config';
import { type EventStoreEnv, eventStoreEnv } from '../config/event-store.env';
import defaultConfig from './mikro-orm-default.config';

export default defineConfig({
  ...defaultConfig(new ConfigService<EventStoreEnv, true>(eventStoreEnv.parse(process.env))),
  debug: true,
  baseDir: import.meta.dirname,
  discovery: { warnWhenNoEntities: false },
  entities: ['.'],
  entitiesTs: ['../app/**/*.entity.ts'],
  migrations: {
    snapshotName: '.snapshot-vending_machines_event_store',
    fileName: (timestamp: string, name?: string) => {
      if (!name) {
        throw new Error('Please specify migration name!');
      }
      return `Migration${timestamp}_${name}`;
    },
  },
  preferTs: true,
});
