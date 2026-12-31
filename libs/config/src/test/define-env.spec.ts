import { defineEnv, defineEnvWithoutDatabase } from '../lib/define-env';
import { hostAndPort } from '../lib/rules';

describe('defineEnv', () => {
  const env = defineEnv('vending_machines_atm', { GRPC_URL: hostAndPort.default('localhost:40051') });

  const defaults = {
    NODE_ENV: 'production',
    PORT: 3_000,
    HTTP_DRAIN_TIMEOUT_MS: 10_000,
    DB_HOST: 'localhost',
    DB_PORT: 5_432,
    DB_USER: 'postgres',
    DB_PASSWORD: 'postgres',
    DB_NAME: 'vending_machines_atm',
    DB_POOL_TIMEOUT_MS: 3_000,
    DB_LOCK_TIMEOUT_MS: 3_000,
    DB_STATEMENT_TIMEOUT_MS: 5_000,
    DB_TRANSACTION_TIMEOUT_MS: 6_000,
    RABBITMQ_URL: 'amqp://rabbitmq:rabbitmq@localhost:5672',
    GRPC_URL: 'localhost:40051',
  };

  const problemsOf = (variables: Record<string, string>): string[] | undefined =>
    env.safeParse(variables).error?.issues.map(({ path, message }) => [...path, message].join(': '));

  it('should use the defaults when nothing is set', () => {
    expect(env.parse({})).toStrictEqual(defaults);
  });

  it('should use the defaults when every variable is empty', () => {
    const empty = Object.fromEntries(Object.keys(defaults).map((name) => [name, '']));

    expect(env.parse(empty)).toStrictEqual(defaults);
  });

  it('should read the shared variables and the ones of the app, and leave out any other', () => {
    const variables = {
      NODE_ENV: 'development',
      PORT: '4000',
      DB_NAME: 'vending_machines',
      RABBITMQ_URL: 'amqps://user:p%40ss@broker/vhost',
      GRPC_URL: '0.0.0.0:50051',
      PATH: '/usr/bin',
    };

    const { PATH: _unknown, ...known } = variables;
    expect(env.parse(variables)).toStrictEqual({ ...defaults, ...known, PORT: 4_000 });
  });

  it('should list every problem at once, without the values', () => {
    expect(
      problemsOf({
        NODE_ENV: 'staging',
        PORT: '99999',
        DB_PORT: 'abc',
        RABBITMQ_URL: 'http://user:secret@broker',
        GRPC_URL: 'nowhere',
        DB_LOCK_TIMEOUT_MS: '5000',
        HTTP_DRAIN_TIMEOUT_MS: '9999',
      }),
    ).toStrictEqual([
      'NODE_ENV: Invalid option: expected one of "development"|"production"|"test"',
      'PORT: must be a port from 1 to 65535',
      'RABBITMQ_URL: must be an amqp:// or amqps:// URL with a host',
      'DB_PORT: must be a port from 1 to 65535',
      'GRPC_URL: must be host:port',
      'DB_STATEMENT_TIMEOUT_MS must be at least 5001 (DB_LOCK_TIMEOUT_MS + 1)',
      'HTTP_DRAIN_TIMEOUT_MS must be at least 10000 (DB_POOL_TIMEOUT_MS + DB_TRANSACTION_TIMEOUT_MS + 1000)',
    ]);
  });

  it.each<{ accepted: Record<string, string>; refused: Record<string, string> }>([
    { accepted: { DB_LOCK_TIMEOUT_MS: '4999' }, refused: { DB_LOCK_TIMEOUT_MS: '5000' } },
    { accepted: { DB_STATEMENT_TIMEOUT_MS: '5999' }, refused: { DB_STATEMENT_TIMEOUT_MS: '6000' } },
    { accepted: { HTTP_DRAIN_TIMEOUT_MS: '10000' }, refused: { HTTP_DRAIN_TIMEOUT_MS: '9999' } },
    { accepted: { DB_POOL_TIMEOUT_MS: '3000' }, refused: { DB_POOL_TIMEOUT_MS: '3001' } },
  ])('should accept $accepted but not $refused beside the default limits', ({ accepted, refused }) => {
    expect(problemsOf(accepted)).toBeUndefined();
    expect(problemsOf(refused)).toHaveLength(1);
  });
});

describe('defineEnvWithoutDatabase', () => {
  const env = defineEnvWithoutDatabase({ GRPC_URL: hostAndPort.default('localhost:40051') });

  it('should read the shared variables and the ones of the app, but none of a database', () => {
    expect(env.parse({ PORT: '', DB_HOST: 'database', HTTP_DRAIN_TIMEOUT_MS: '1' })).toStrictEqual({
      NODE_ENV: 'production',
      PORT: 3_000,
      HTTP_DRAIN_TIMEOUT_MS: 1,
      RABBITMQ_URL: 'amqp://rabbitmq:rabbitmq@localhost:5672',
      GRPC_URL: 'localhost:40051',
    });
  });
});
