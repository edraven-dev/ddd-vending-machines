import { Logger } from '@nestjs/common';
import { ExpressAdapter } from '@nestjs/platform-express';

const sweepIntervalMs = 100;

export class GracefulExpressAdapter extends ExpressAdapter {
  private closing?: Promise<void>;

  constructor(private readonly drainTimeoutMs = 10_000) {
    super();
  }

  override close(): Promise<void> {
    this.closing ??= this.drain();
    return this.closing;
  }

  private async drain(): Promise<void> {
    const server = this.getHttpServer();
    if (!server) {
      await super.close();
      return;
    }
    const sweep = setInterval(() => server.closeIdleConnections(), sweepIntervalMs).unref();
    const cap = setTimeout(() => {
      server.getConnections((_error, count) => {
        Logger.warn(
          `${count} connection(s) still open after ${this.drainTimeoutMs} ms; closing them`,
          GracefulExpressAdapter.name,
        );
        server.closeAllConnections();
      });
    }, this.drainTimeoutMs).unref();
    try {
      await super.close();
    } finally {
      clearInterval(sweep);
      clearTimeout(cap);
    }
  }
}
