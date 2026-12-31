import { once } from 'node:events';
import { type AddressInfo, createServer } from 'node:net';
import { runApp } from '../../../../../tools/vitest/run-app';

describe('The built app', () => {
  it('should log why it stops when its port is taken', async () => {
    const server = createServer().listen(0);
    await once(server, 'listening');
    const { port } = server.address() as AddressInfo;

    const { exitCode, entries } = runApp({ PORT: String(port) });
    server.close();

    expect(exitCode).toBe(1);
    expect(entries.at(-1)).toMatchObject({
      level: 'fatal',
      context: 'logCrashes',
      err: { message: `listen EADDRINUSE: address already in use :::${port}` },
    });
  });
});
