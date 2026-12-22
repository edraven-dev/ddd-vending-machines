import { positiveIntegerFromEnv } from '../env/positive-integer-from-env';
import { closeWithin } from '../shutdown/close-within';

const CLOSE_TIMEOUT_MS = 1_000;

interface ConnectionPool {
  end(): Promise<void>;
}

interface DatabaseLimits {
  connectionTimeoutMillis: number;
  options: string;
  onPoolCreated: (pool: ConnectionPool) => void;
}

// The pool waits for its running queries, and those never end once Postgres has stopped answering
const limitClosing = (pool: ConnectionPool): void => {
  const end = pool.end.bind(pool);
  pool.end = () => closeWithin(CLOSE_TIMEOUT_MS, end(), 'connection to Postgres', 'Database');
};

export const databaseLimitsFromEnv = (): DatabaseLimits => {
  const poolTimeoutMs = positiveIntegerFromEnv('DB_POOL_TIMEOUT_MS', 3_000);
  const lockTimeoutMs = positiveIntegerFromEnv('DB_LOCK_TIMEOUT_MS', 3_000);
  const statementTimeoutMs = positiveIntegerFromEnv('DB_STATEMENT_TIMEOUT_MS', 5_000);
  const transactionTimeoutMs = positiveIntegerFromEnv('DB_TRANSACTION_TIMEOUT_MS', 6_000);

  return {
    connectionTimeoutMillis: poolTimeoutMs,
    options: `-c lock_timeout=${lockTimeoutMs} -c statement_timeout=${statementTimeoutMs} -c transaction_timeout=${transactionTimeoutMs}`,
    onPoolCreated: limitClosing,
  };
};
