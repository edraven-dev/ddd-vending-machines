import { type sendUnaryData, Server, ServerCredentials, status } from '@grpc/grpc-js';
import type { AtmProtoService, CreateAtmResponse } from '@vending-machines/proto';
import { Id } from '@vending-machines/shared';
import { createRequire } from 'node:module';
import { type AddressInfo, connect, createServer, type Socket } from 'node:net';
import { dirname, join } from 'node:path';
import { lastValueFrom } from 'rxjs';
import { loadService } from '../../../../../../tools/vitest/grpc-client';
import { connectPerCall } from '../../../infrastructure/grpc/grpc-connection';

describe('connectPerCall against a gRPC server - e2e', () => {
  const protoDir = dirname(createRequire(import.meta.url).resolve('@vending-machines/proto/package.json'));
  const protoPath = join(protoDir, 'src/lib/atm/atm.proto');
  const server = new Server();
  const open = new Set<Socket>();
  let accepted = 0;
  let hanging = false;
  let serverPort: number;
  const proxy = createServer((client) => {
    accepted += 1;
    open.add(client);
    client.on('error', () => undefined);
    client.on('close', () => open.delete(client));
    if (!hanging) {
      const upstream = connect(serverPort, '127.0.0.1');
      upstream.on('error', () => undefined);
      client.on('close', () => upstream.destroy());
      client.pipe(upstream).pipe(client);
    }
  });
  let createAtm: () => Promise<CreateAtmResponse>;

  beforeAll(async () => {
    server.addService(loadService('atm/atm.proto', 'atm.AtmProtoService'), {
      createAtm: (_call: unknown, callback: sendUnaryData<object>) => callback(null, { id: Id.generate().value }),
    });
    serverPort = await new Promise<number>((resolve, reject) => {
      server.bindAsync('127.0.0.1:0', ServerCredentials.createInsecure(), (error, port) =>
        error ? reject(error) : resolve(port),
      );
    });
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
    const { port } = proxy.address() as AddressInfo;
    const call = connectPerCall<AtmProtoService>('AtmProtoService', {
      package: 'atm',
      protoPath,
      url: `127.0.0.1:${port}`,
    });
    createAtm = () =>
      lastValueFrom(call((atm) => atm.createAtm({ operationId: Id.generate().value }, { deadline: Date.now() + 500 })));
  });

  beforeEach(() => {
    accepted = 0;
    hanging = false;
  });

  afterAll(() => {
    // grpc-js keeps a connection open until the server has answered once
    open.forEach((socket) => socket.destroy());
    proxy.close();
    server.forceShutdown();
  });

  it('should open a connection for each call and close it afterwards', async () => {
    await createAtm();
    await Promise.all([createAtm(), createAtm()]);

    expect(accepted).toBe(3);
    await vi.waitFor(() => expect(open.size).toBe(0));
  });

  it('should reach a server that hung with the first call after it answers again', async () => {
    hanging = true;
    await expect(createAtm()).rejects.toMatchObject({ code: status.DEADLINE_EXCEEDED });
    hanging = false;

    await expect(createAtm()).resolves.toBeDefined();
  });
});
