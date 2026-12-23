import type { ConfigService, SharedEnv } from '@vending-machines/config';

export const databaseConnection = (config: ConfigService<SharedEnv, true>) => {
  const dbName = config.get('DB_NAME', { infer: true });

  return {
    host: config.get('DB_HOST', { infer: true }),
    port: config.get('DB_PORT', { infer: true }),
    user: config.get('DB_USER', { infer: true }),
    password: config.get('DB_PASSWORD', { infer: true }),
    // The integration specs empty their database, so it is never the one of the app
    dbName: config.get('NODE_ENV', { infer: true }) === 'test' ? `${dbName}_test` : dbName,
  };
};
