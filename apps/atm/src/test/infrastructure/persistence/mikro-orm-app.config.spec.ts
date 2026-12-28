import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ConfigModule } from '@vending-machines/config';
import { LoggerModule } from '@vending-machines/logger';
import { atmEnv } from '../../../config/atm.env';
import { MikroOrmConfig } from '../../../infrastructure/persistence/mikro-orm-app.config';

describe('MikroOrmConfig', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('should warn under its own name when the connection pool does not close', async () => {
    const module = await Test.createTestingModule({
      imports: [ConfigModule.forRoot(atmEnv), LoggerModule],
      providers: [MikroOrmConfig],
    }).compile();
    const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
    const pool = { end: () => new Promise<void>(() => undefined) };
    module.get(MikroOrmConfig).createMikroOrmOptions().driverOptions?.onPoolCreated(pool);
    vi.useFakeTimers();

    void pool.end();
    await vi.advanceTimersByTimeAsync(1_000);

    expect(warn.mock.calls).toStrictEqual([
      ['The connection to Postgres did not close within 1000 ms; shutting down without it', 'MikroOrmConfig'],
    ]);
  });
});
