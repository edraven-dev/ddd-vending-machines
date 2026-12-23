import type { LoggerService, NestApplicationOptions } from '@nestjs/common';
import { ExpressAdapter } from '@nestjs/platform-express';
import type { Server, ServerResponse } from 'node:http';

const checkIntervalMs = 100;

const countConnections = (server: Server) =>
  new Promise<number>((resolve) => {
    server.getConnections((_error, count) => resolve(count));
  });

export class GracefulExpressAdapter extends ExpressAdapter {
  private readonly openResponses = new Set<ServerResponse>();
  private closingSince?: number;
  private closing?: Promise<void>;

  constructor(
    private readonly appLogger: LoggerService,
    public drainTimeoutMs = 10_000,
    private readonly lingerMs = 1_000,
  ) {
    super();
  }

  get isClosing(): boolean {
    return this.closingSince !== undefined;
  }

  override initHttpServer(options: NestApplicationOptions): void {
    super.initHttpServer(options);
    this.getHttpServer().prependListener('request', (_request, response) => {
      if (this.isClosing) {
        response.setHeader('Connection', 'close');
      }
      this.openResponses.add(response);
      response.once('close', () => this.openResponses.delete(response));
    });
  }

  override beforeClose(): void {
    super.beforeClose();
    this.startClosing();
  }

  override close(): Promise<void> {
    this.closing ??= this.drain(this.startClosing());
    return this.closing;
  }

  private startClosing(): number {
    if (this.closingSince === undefined) {
      this.closingSince = performance.now();
      for (const response of this.openResponses) {
        if (!response.headersSent) {
          response.setHeader('Connection', 'close');
        }
      }
    }
    return this.closingSince;
  }

  private async drain(closingSince: number): Promise<void> {
    const server = this.getHttpServer();
    if (!server) {
      await super.close();
      return;
    }
    const drainUntil = performance.now() + this.drainTimeoutMs;
    await this.linger(server, Math.min(closingSince + this.lingerMs, drainUntil));
    const drainLeftMs = Math.max(drainUntil - performance.now(), 0);
    const sweep = setInterval(() => server.closeIdleConnections(), checkIntervalMs).unref();
    const cap = setTimeout(() => {
      server.getConnections((_error, count) => {
        this.appLogger.warn(
          `${count} connection(s) still open after ${this.drainTimeoutMs} ms; closing them`,
          GracefulExpressAdapter.name,
        );
        server.closeAllConnections();
      });
    }, drainLeftMs).unref();
    try {
      await super.close();
    } finally {
      clearInterval(sweep);
      clearTimeout(cap);
    }
  }

  private async linger(server: Server, lingerUntil: number): Promise<void> {
    let leftMs = lingerUntil - performance.now();
    while (leftMs > 0 && (await countConnections(server)) > 0) {
      const waitMs = Math.min(checkIntervalMs, leftMs);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
      leftMs = lingerUntil - performance.now();
    }
  }
}
