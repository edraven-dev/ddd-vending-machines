import { runApp } from '../../../../../tools/vitest/run-app';

describe('The built app', () => {
  it('should log why the app stops when Postgres is down', () => {
    const { exitCode, entries } = runApp({ DB_HOST: '127.0.0.1', DB_PORT: '1' });

    expect(exitCode).toBe(1);
    expect(entries.at(-1)).toMatchObject({
      level: 'fatal',
      context: 'logCrashes',
      err: { message: 'connect ECONNREFUSED 127.0.0.1:1' },
    });
  });
});
