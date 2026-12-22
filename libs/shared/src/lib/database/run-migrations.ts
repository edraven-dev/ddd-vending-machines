import type { MikroORM } from '@mikro-orm/core';

export const runMigrations = async (orm: MikroORM): Promise<void> => {
  const em = orm.em.fork();
  em.setSessionContext({ variables: { statement_timeout: 0, transaction_timeout: 0 } });
  await em.transactional((tx) => orm.migrator.up({ transaction: tx.getTransactionContext() }));
};
