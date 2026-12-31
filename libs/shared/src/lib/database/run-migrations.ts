import type { MikroORM } from '@mikro-orm/core';

let running = false;

export const migrationsAreRunning = (): boolean => running;

export const runMigrations = async (orm: MikroORM): Promise<void> => {
  const em = orm.em.fork();
  em.setSessionContext({ variables: { statement_timeout: 0, transaction_timeout: 0 } });
  running = true;
  try {
    await em.transactional((tx) => orm.migrator.up({ transaction: tx.getTransactionContext() }));
  } finally {
    running = false;
  }
};
