import { Inject, Injectable, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { z } from 'zod';
import { ConfigModule } from '../lib/config.module';
import { defineEnv } from '../lib/define-env';
import { milliseconds, positiveInteger } from '../lib/rules';

const env = defineEnv('vending_machines_config', {
  GRPC_DEADLINE_MS: milliseconds.default(5_000),
  MAX_ITEMS: positiveInteger.optional(),
});
type Env = z.output<typeof env>;

@Injectable()
class Consumer {
  constructor(@Inject(ConfigService) readonly config: ConfigService<Env, true>) {}
}

@Module({ providers: [Consumer] })
class FeatureModule {}

describe('ConfigModule', () => {
  const configOf = async (): Promise<ConfigService<Env, true>> => {
    const module = await Test.createTestingModule({ imports: [ConfigModule.forRoot(env), FeatureModule] }).compile();
    return module.get(Consumer, { strict: false }).config;
  };

  beforeEach(() => {
    for (const name of Object.keys(env.parse({}))) {
      vi.stubEnv(name, undefined);
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it('should give every module the validated settings, typed', async () => {
    vi.stubEnv('PORT', '4000');
    vi.stubEnv('GRPC_DEADLINE_MS', '');

    const config = await configOf();
    const port = config.get('PORT', { infer: true });

    expectTypeOf(port).toEqualTypeOf<number>();
    expect(port).toBe(4_000);
    expect(config.get('GRPC_DEADLINE_MS', { infer: true })).toBe(5_000);
  });

  it('should leave an empty optional variable unset', async () => {
    vi.stubEnv('MAX_ITEMS', '');

    const config = await configOf();

    expect(config.get('MAX_ITEMS', { infer: true })).toBeUndefined();
  });

  it('should stop the start with one error that names every problem, without the values', async () => {
    vi.stubEnv('DB_PORT', 'abc');
    vi.stubEnv('RABBITMQ_URL', 'http://user:secret@broker');
    vi.stubEnv('DB_LOCK_TIMEOUT_MS', '5000');

    await expect(configOf()).rejects.toThrow(
      new Error(
        [
          'Config validation error: DB_PORT: must be a port from 1 to 65535',
          'RABBITMQ_URL: must be an amqp:// or amqps:// URL with a host',
          'DB_STATEMENT_TIMEOUT_MS must be at least 5001 (DB_LOCK_TIMEOUT_MS + 1)',
        ].join('\n'),
      ),
    );
  });

  it('should leave the .env file to Node', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'config-module-'));
    onTestFinished(() => rm(directory, { recursive: true }));
    await writeFile(join(directory, '.env'), 'PORT=4000');
    vi.spyOn(process, 'cwd').mockReturnValue(directory);

    const config = await configOf();

    expect(config.get('PORT', { infer: true })).toBe(3_000);
  });
});
