import { MikroORM } from '@mikro-orm/core';
import { Logger } from '@nestjs/common';
import { ConfigService, type SharedEnv } from '@vending-machines/config';
import { once } from 'node:events';
import { databaseLimits } from '../lib/database/database-limits';
import { runMigrations } from '../lib/database/run-migrations';

describe('databaseLimits', () => {
  const limits = databaseLimits(
    new ConfigService<SharedEnv, true>({
      DB_POOL_TIMEOUT_MS: 100,
      DB_LOCK_TIMEOUT_MS: 200,
      DB_STATEMENT_TIMEOUT_MS: 300,
      DB_TRANSACTION_TIMEOUT_MS: 400,
    }),
    Logger,
  );

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('should give the driver each limit', () => {
    expect(limits).toEqual({
      connectionTimeoutMillis: 100,
      options: '-c lock_timeout=200 -c statement_timeout=300 -c transaction_timeout=400',
      stream: expect.any(Function),
      onPoolCreated: expect.any(Function),
    });
  });

  it('should close a connection that has been silent for 30 s longer than the transaction limit', async () => {
    const socket = limits.stream();
    expect(socket.timeout).toBe(30_400);

    const closed = once(socket, 'close');
    socket.emit('timeout');

    await expect(closed).rejects.toThrow('Postgres has not answered for 30400 ms');
  });

  it.each([
    { outcome: 'succeeded', migrate: () => Promise.resolve() },
    { outcome: 'failed', migrate: () => Promise.reject(new Error('syntax error')) },
  ])('should keep a silent connection while migrations run, but not once they have $outcome', async ({ migrate }) => {
    const socket = limits.stream();
    socket.on('error', () => undefined);
    let closedMeanwhile: boolean | undefined;
    const transactional = (): Promise<void> => {
      socket.emit('timeout');
      closedMeanwhile = socket.destroyed;
      return migrate();
    };
    const em = { fork: () => ({ setSessionContext: () => undefined, transactional }) };
    const orm: MikroORM = Object.setPrototypeOf({ em }, MikroORM.prototype);

    await Promise.allSettled([runMigrations(orm)]);
    socket.emit('timeout');

    expect(closedMeanwhile).toBe(false);
    expect(socket.destroyed).toBe(true);
  });

  it('should close a pool as usual when its queries end', async () => {
    const end = vi.fn<() => Promise<void>>(async () => undefined);
    const pool = { end };

    limits.onPoolCreated(pool);
    await pool.end();

    expect(end).toHaveBeenCalledOnce();
    expect(end.mock.contexts).toStrictEqual([pool]);
  });

  it('should give a pool 1 s to close when its queries never end', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
    const pool = { end: () => new Promise<void>(() => undefined) };
    limits.onPoolCreated(pool);
    let closed = false;

    const closing = pool.end().then(() => {
      closed = true;
    });
    await vi.advanceTimersByTimeAsync(999);
    expect(closed).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    expect(closed).toBe(true);
    await closing;
    expect(warn.mock.calls).toStrictEqual([
      ['The connection to Postgres did not close within 1000 ms; shutting down without it'],
    ]);
  });
});
