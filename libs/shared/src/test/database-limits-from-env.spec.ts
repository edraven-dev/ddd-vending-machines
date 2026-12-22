import { Logger } from '@nestjs/common';
import { databaseLimitsFromEnv } from '../lib/database/database-limits-from-env';

describe('databaseLimitsFromEnv', () => {
  const names = ['DB_POOL_TIMEOUT_MS', 'DB_LOCK_TIMEOUT_MS', 'DB_STATEMENT_TIMEOUT_MS', 'DB_TRANSACTION_TIMEOUT_MS'];

  beforeEach(() => {
    for (const name of names) {
      vi.stubEnv(name, undefined);
    }
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('should return the defaults when no variable is set', () => {
    expect(databaseLimitsFromEnv()).toEqual({
      connectionTimeoutMillis: 3_000,
      options: '-c lock_timeout=3000 -c statement_timeout=5000 -c transaction_timeout=6000',
      onPoolCreated: expect.any(Function),
    });
  });

  it.each([
    {
      name: 'DB_POOL_TIMEOUT_MS',
      connectionTimeoutMillis: 250,
      options: '-c lock_timeout=3000 -c statement_timeout=5000 -c transaction_timeout=6000',
    },
    {
      name: 'DB_LOCK_TIMEOUT_MS',
      connectionTimeoutMillis: 3_000,
      options: '-c lock_timeout=250 -c statement_timeout=5000 -c transaction_timeout=6000',
    },
    {
      name: 'DB_STATEMENT_TIMEOUT_MS',
      connectionTimeoutMillis: 3_000,
      options: '-c lock_timeout=3000 -c statement_timeout=250 -c transaction_timeout=6000',
    },
    {
      name: 'DB_TRANSACTION_TIMEOUT_MS',
      connectionTimeoutMillis: 3_000,
      options: '-c lock_timeout=3000 -c statement_timeout=5000 -c transaction_timeout=250',
    },
  ])('should read $name and keep the other defaults', ({ name, connectionTimeoutMillis, options }) => {
    vi.stubEnv(name, '250');

    expect(databaseLimitsFromEnv()).toEqual({ connectionTimeoutMillis, options, onPoolCreated: expect.any(Function) });
  });

  it.each(names)('should refuse an invalid %s and name the variable', (name) => {
    vi.stubEnv(name, '0');

    expect(() => databaseLimitsFromEnv()).toThrow(`${name} must be a positive integer, got "0"`);
  });

  it('should close a pool as usual when its queries end', async () => {
    const end = vi.fn<() => Promise<void>>(async () => undefined);
    const pool = { end };

    databaseLimitsFromEnv().onPoolCreated(pool);
    await pool.end();

    expect(end).toHaveBeenCalledOnce();
    expect(end.mock.contexts).toStrictEqual([pool]);
  });

  it('should give a pool 1 s to close when its queries never end', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
    const pool = { end: () => new Promise<void>(() => undefined) };
    databaseLimitsFromEnv().onPoolCreated(pool);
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
      ['The connection to Postgres did not close within 1000 ms; shutting down without it', 'Database'],
    ]);
  });
});
