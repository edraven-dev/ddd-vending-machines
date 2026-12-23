import { ConfigService, type SharedEnv } from '@vending-machines/config';
import { databaseConnection } from '../lib/database/database-connection';

describe('databaseConnection', () => {
  const connection = { host: 'postgres', port: 5_433, user: 'atm', password: 'secret' };

  it.each<{ env: SharedEnv['NODE_ENV']; dbName: string }>([
    { env: 'production', dbName: 'vending_machines' },
    { env: 'development', dbName: 'vending_machines' },
    { env: 'test', dbName: 'vending_machines_test' },
  ])('should connect to $dbName when NODE_ENV is $env', ({ env, dbName }) => {
    const config = new ConfigService<SharedEnv, true>({
      NODE_ENV: env,
      DB_HOST: connection.host,
      DB_PORT: connection.port,
      DB_USER: connection.user,
      DB_PASSWORD: connection.password,
      DB_NAME: 'vending_machines',
    });

    expect(databaseConnection(config)).toStrictEqual({ ...connection, dbName });
  });
});
