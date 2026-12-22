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
  });

  it('should return the defaults when no variable is set', () => {
    expect(databaseLimitsFromEnv()).toEqual({
      connectionTimeoutMillis: 3_000,
      options: '-c lock_timeout=3000 -c statement_timeout=5000 -c transaction_timeout=6000',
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

    expect(databaseLimitsFromEnv()).toEqual({ connectionTimeoutMillis, options });
  });

  it.each(names)('should refuse an invalid %s and name the variable', (name) => {
    vi.stubEnv(name, '0');

    expect(() => databaseLimitsFromEnv()).toThrow(`${name} must be a positive integer, got "0"`);
  });
});
