import { Logger } from '@nestjs/common';
import { ConfigService, type SharedEnv } from '@vending-machines/config';
import { databaseLimits } from '../lib/database/database-limits';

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
      onPoolCreated: expect.any(Function),
    });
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
