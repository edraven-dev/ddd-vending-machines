import './load-env';
import { defineConfig } from '@mikro-orm/postgresql';
import { InboxEntity } from '@vending-machines/events/inbox';
import { OutboxEntity } from '@vending-machines/events/outbox';
import defaultConfig from './mikro-orm-default.config';

export default defineConfig({
  ...defaultConfig,
  debug: true,
  baseDir: import.meta.dirname,
  discovery: { warnWhenNoEntities: false },
  entities: ['.', InboxEntity, OutboxEntity],
  entitiesTs: ['../app/**/*.entity.ts', InboxEntity, OutboxEntity],
  migrations: {
    snapshotName: '.snapshot-vending_machines_management',
    fileName: (timestamp: string, name?: string) => {
      if (!name) {
        throw new Error('Please specify migration name!');
      }
      return `Migration${timestamp}_${name}`;
    },
  },
  preferTs: true,
});
