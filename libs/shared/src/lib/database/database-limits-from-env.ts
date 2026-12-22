import { positiveIntegerFromEnv } from '../env/positive-integer-from-env';

export const databaseLimitsFromEnv = (): { connectionTimeoutMillis: number; options: string } => {
  const poolTimeoutMs = positiveIntegerFromEnv('DB_POOL_TIMEOUT_MS', 3_000);
  const lockTimeoutMs = positiveIntegerFromEnv('DB_LOCK_TIMEOUT_MS', 3_000);
  const statementTimeoutMs = positiveIntegerFromEnv('DB_STATEMENT_TIMEOUT_MS', 5_000);
  const transactionTimeoutMs = positiveIntegerFromEnv('DB_TRANSACTION_TIMEOUT_MS', 6_000);

  return {
    connectionTimeoutMillis: poolTimeoutMs,
    options: `-c lock_timeout=${lockTimeoutMs} -c statement_timeout=${statementTimeoutMs} -c transaction_timeout=${transactionTimeoutMs}`,
  };
};
