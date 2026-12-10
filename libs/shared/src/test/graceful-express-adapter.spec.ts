import { Controller, Get, type INestApplication, Logger, Module, Res } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { Response } from 'express';
import { Agent, get, type IncomingMessage, type RequestOptions } from 'node:http';
import { text } from 'node:stream/consumers';
import { GracefulExpressAdapter } from '../lib/http/graceful-express-adapter';

@Controller()
class HeldController {
  readonly held: Response[] = [];

  @Get('held')
  hold(@Res() response: Response): void {
    this.held.push(response);
  }
}

@Module({ controllers: [HeldController] })
class TestModule {}

describe('GracefulExpressAdapter', () => {
  describe('closing a listening app', () => {
    let agent: Agent;
    let adapter: GracefulExpressAdapter;
    let app: INestApplication;
    let held: Response[];
    let url: string;

    const start = async (drainTimeoutMs?: number) => {
      adapter = new GracefulExpressAdapter(drainTimeoutMs);
      app = await NestFactory.create(TestModule, adapter, { logger: false });
      await app.listen(0, '127.0.0.1');
      held = app.get(HeldController).held;
      url = await app.getUrl();
      return adapter.getHttpServer();
    };

    const request = (path: string, options: RequestOptions = { agent }) =>
      new Promise<IncomingMessage>((resolve, reject) => {
        get(new URL(path, url), options, resolve).on('error', reject);
      });

    beforeEach(() => {
      agent = new Agent({ keepAlive: true });
    });

    afterEach(async () => {
      vi.useRealTimers();
      vi.restoreAllMocks();
      agent.destroy();
      adapter.getHttpServer().closeAllConnections();
      await app.close();
    });

    it('should answer a request in flight across sweeps while the app waits for it', async () => {
      const server = await start();
      const response = request('held');
      await vi.waitFor(() => expect(held).toHaveLength(1));
      const closed = vi.fn<() => void>();

      const closing = app.close().then(closed);
      await vi.waitFor(() => expect(server.listening).toBe(false));
      const sweep = vi.spyOn(server, 'closeIdleConnections');
      await vi.waitFor(() => expect(sweep.mock.calls.length).toBeGreaterThanOrEqual(2), { timeout: 2_000 });
      expect(closed).not.toHaveBeenCalled();
      held[0].send('done');
      const answer = await response;

      expect(answer.statusCode).toBe(200);
      await expect(text(answer)).resolves.toBe('done');
      await closing;
      expect(closed).toHaveBeenCalledOnce();
    });

    it('should close a busy keep-alive connection right after its response', async () => {
      const server = await start(3_000);
      server.keepAliveTimeout = 60_000;
      const response = request('held');
      await vi.waitFor(() => expect(held).toHaveLength(1));

      const closing = app.close();
      await vi.waitFor(() => expect(server.listening).toBe(false));
      held[0].send('done');
      const answer = await response;
      await text(answer);
      const answeredAt = performance.now();
      await closing;

      expect(performance.now() - answeredAt).toBeLessThan(1_000);
      expect(answer.headers.connection).toBe('keep-alive');
    });

    it('should reset the connections still open after the drain timeout and warn about them', async () => {
      await start(200);
      const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      const failure = request('held').catch((error: unknown) => error);
      await vi.waitFor(() => expect(held).toHaveLength(1));

      const startedAt = performance.now();
      await app.close();
      const elapsed = performance.now() - startedAt;

      expect(elapsed).toBeGreaterThanOrEqual(190);
      expect(elapsed).toBeLessThan(1_000);
      expect(await failure).toHaveProperty('code', 'ECONNRESET');
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        '1 connection(s) still open after 200 ms; closing them',
        'GracefulExpressAdapter',
      );
    });

    it('should give connections 10 s to finish by default', async () => {
      const server = await start();
      const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      const failure = request('held').catch((error: unknown) => error);
      await vi.waitFor(() => expect(held).toHaveLength(1));
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

      const closing = app.close();
      await vi.advanceTimersByTimeAsync(9_999);
      expect(server.listening).toBe(false);
      expect(warn).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        '1 connection(s) still open after 10000 ms; closing them',
        'GracefulExpressAdapter',
      );
      await closing;

      expect(await failure).toHaveProperty('code', 'ECONNRESET');
    });

    it('should refuse new connections while it drains', async () => {
      const server = await start();
      const response = request('held');
      await vi.waitFor(() => expect(held).toHaveLength(1));

      const closing = app.close();
      await vi.waitFor(() => expect(server.listening).toBe(false));

      await expect(request('held', { agent: false })).rejects.toHaveProperty('code', 'ECONNREFUSED');
      held[0].send('done');
      expect((await response).statusCode).toBe(200);
      await closing;
    });

    it('should stop its timers once the server has closed', async () => {
      const server = await start();
      const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
      const sweep = vi.spyOn(server, 'closeIdleConnections');
      await app.close();
      const sweeps = sweep.mock.calls.length;

      await vi.advanceTimersByTimeAsync(20_000);

      expect(sweep).toHaveBeenCalledTimes(sweeps);
      expect(warn).not.toHaveBeenCalled();
    });

    it('should close the server once, however often it is asked to', async () => {
      const server = await start();
      const close = vi.spyOn(server, 'close');

      const closing = adapter.close();
      expect(adapter.close()).toBe(closing);
      await closing;

      expect(adapter.close()).toBe(closing);
      expect(close).toHaveBeenCalledOnce();
    });
  });

  describe('closing an app that never listened', () => {
    it('should resolve without an HTTP server', async () => {
      await expect(new GracefulExpressAdapter().close()).resolves.toBeUndefined();
    });

    it('should resolve with an HTTP server that never listened', async () => {
      const adapter = new GracefulExpressAdapter();
      const app = await NestFactory.create(TestModule, adapter, { logger: false });

      await expect(app.close()).resolves.toBeUndefined();
      await expect(adapter.close()).resolves.toBeUndefined();
    });
  });
});
