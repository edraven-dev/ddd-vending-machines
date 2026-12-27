import { runApp } from '../../../../../tools/vitest/run-app';

describe('The built app against PostgreSQL', () => {
  it('should log what grpc-js reports and why the app stops when it cannot serve gRPC', () => {
    // Reserved for documentation, so never an address of this machine
    const { exitCode, entries } = runApp({ GRPC_URL: '192.0.2.1:40051' });

    expect(exitCode).toBe(1);
    expect(entries).toContainEqual(expect.objectContaining({ level: 'error', context: 'GrpcLogger' }));
    expect(entries.at(-1)).toMatchObject({
      level: 'fatal',
      context: 'logCrashes',
      err: { message: expect.stringContaining('EADDRNOTAVAIL') },
    });
  });
});
