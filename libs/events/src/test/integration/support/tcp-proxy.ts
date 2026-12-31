import { connect, createServer, type Server, type Socket } from 'node:net';
import { broker } from './broker';

export class TcpProxy {
  private server: Server | undefined;
  private readonly sockets = new Set<Socket>();
  private blackholed = false;
  private frozen = false;
  port = 0;

  constructor(
    private readonly targetHost = broker.host,
    private readonly targetPort = broker.port,
  ) {}

  async start(): Promise<void> {
    const server = createServer((client) => this.accept(client));
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.port, '127.0.0.1', () => resolve());
    });
    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('The proxy has no TCP address');
    }
    this.port = address.port;
    this.server = server;
    this.blackholed = false;
    this.frozen = false;
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = undefined;
    this.drop();
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }

  drop(): void {
    for (const socket of this.sockets) {
      socket.destroy();
    }
    this.sockets.clear();
  }

  freeze(): void {
    this.frozen = true;
  }

  /** The open connections carry nothing more, as if the machine behind them were gone. New ones work. */
  silence(): void {
    for (const socket of this.sockets) {
      socket.pause();
    }
  }

  blackhole(): void {
    this.blackholed = true;
  }

  reset(): void {
    this.drop();
    this.blackholed = false;
    this.frozen = false;
  }

  get running(): boolean {
    return this.server !== undefined;
  }

  private accept(client: Socket): void {
    this.sockets.add(client);
    client.on('error', () => undefined);
    client.on('close', () => this.sockets.delete(client));
    if (this.blackholed) {
      return;
    }
    const upstream = connect(this.targetPort, this.targetHost);
    this.sockets.add(upstream);
    upstream.on('error', () => undefined);
    upstream.on('close', () => {
      this.sockets.delete(upstream);
      client.destroy();
    });
    client.on('close', () => upstream.destroy());
    client.on('data', (data) => upstream.write(data));
    upstream.on('data', (data) => {
      if (!this.frozen) {
        client.write(data);
      }
    });
  }
}
