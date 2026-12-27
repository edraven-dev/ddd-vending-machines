import type { LoggerService } from '@nestjs/common';
import type { ConfigService, SharedEnv } from '@vending-machines/config';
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
const limitClosing = (pool: ConnectionPool, logger: LoggerService): void => {
  const end = pool.end.bind(pool);
  pool.end = () => closeWithin(CLOSE_TIMEOUT_MS, end(), 'connection to Postgres', logger);
};

export const databaseLimits = (config: ConfigService<SharedEnv, true>, logger: LoggerService): DatabaseLimits => {
  const poolTimeoutMs = config.get('DB_POOL_TIMEOUT_MS', { infer: true });
  const lockTimeoutMs = config.get('DB_LOCK_TIMEOUT_MS', { infer: true });
  const statementTimeoutMs = config.get('DB_STATEMENT_TIMEOUT_MS', { infer: true });
  const transactionTimeoutMs = config.get('DB_TRANSACTION_TIMEOUT_MS', { infer: true });

  return {
    connectionTimeoutMillis: poolTimeoutMs,
    options: `-c lock_timeout=${lockTimeoutMs} -c statement_timeout=${statementTimeoutMs} -c transaction_timeout=${transactionTimeoutMs}`,
    onPoolCreated: (pool) => limitClosing(pool, logger),
  };
};
