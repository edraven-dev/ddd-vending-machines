import { runApp } from '../../../../../tools/vitest/run-app';

describe('The built app', () => {
  it('should log what grpc-js reports and why the app stops when Postgres is down', () => {
    const { exitCode, entries } = runApp({
      DB_HOST: '127.0.0.1',
      DB_PORT: '1',
      // grpc-js reports that it can't use such a proxy
      grpc_proxy: 'socks5://127.0.0.1:1',
    });

    expect(exitCode).toBe(1);
    expect(entries).toContainEqual(expect.objectContaining({ level: 'error', context: 'GrpcLogger' }));
    expect(entries.at(-1)).toMatchObject({
      level: 'fatal',
      context: 'logCrashes',
      err: { message: 'connect ECONNREFUSED 127.0.0.1:1' },
    });
  });
});
