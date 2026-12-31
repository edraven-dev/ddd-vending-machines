import type { LoggerService } from '@nestjs/common';
import type { ConfigService, SharedEnv } from '@vending-machines/config';
import { Socket } from 'node:net';
import { closeWithin } from '../shutdown/close-within';
import { migrationsAreRunning } from './run-migrations';

const CLOSE_TIMEOUT_MS = 1_000;
// The transaction of the outbox relay has no limit and can wait 10 s for RabbitMQ
const SILENCE_MARGIN_MS = 30_000;

interface ConnectionPool {
  end(): Promise<void>;
}

interface DatabaseLimits {
  connectionTimeoutMillis: number;
  options: string;
  stream: () => Socket;
  onPoolCreated: (pool: ConnectionPool) => void;
}

// The pool waits for its running queries, and those end too late once Postgres has stopped answering
const limitClosing = (pool: ConnectionPool, logger: LoggerService): void => {
  const end = pool.end.bind(pool);
  pool.end = () => closeWithin(CLOSE_TIMEOUT_MS, end(), 'connection to Postgres', logger);
};

// Postgres enforces its limits itself, so they end nothing once it is gone
const openSocket = (silenceLimitMs: number): Socket => {
  const socket = new Socket();
  // Not as the callback of setTimeout(), which runs only once
  socket.on('timeout', () => {
    if (!migrationsAreRunning()) {
      socket.destroy(new Error(`Postgres has not answered for ${silenceLimitMs} ms`));
    }
  });
  return socket.setTimeout(silenceLimitMs);
};

export const databaseLimits = (config: ConfigService<SharedEnv, true>, logger: LoggerService): DatabaseLimits => {
  const poolTimeoutMs = config.get('DB_POOL_TIMEOUT_MS', { infer: true });
  const lockTimeoutMs = config.get('DB_LOCK_TIMEOUT_MS', { infer: true });
  const statementTimeoutMs = config.get('DB_STATEMENT_TIMEOUT_MS', { infer: true });
  const transactionTimeoutMs = config.get('DB_TRANSACTION_TIMEOUT_MS', { infer: true });

  return {
    connectionTimeoutMillis: poolTimeoutMs,
    options: `-c lock_timeout=${lockTimeoutMs} -c statement_timeout=${statementTimeoutMs} -c transaction_timeout=${transactionTimeoutMs}`,
    stream: () => openSocket(transactionTimeoutMs + SILENCE_MARGIN_MS),
    onPoolCreated: (pool) => limitClosing(pool, logger),
  };
};
