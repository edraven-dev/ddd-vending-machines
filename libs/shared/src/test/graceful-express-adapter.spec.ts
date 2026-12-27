import {
  Controller,
  Get,
  type INestApplication,
  Injectable,
  Logger,
  Module,
  type OnModuleDestroy,
  Res,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { Request, Response } from 'express';
import { Agent, get, type IncomingMessage, type RequestOptions } from 'node:http';
import type { Socket } from 'node:net';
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

@Injectable()
class ShutdownHook implements OnModuleDestroy {
  running?: Promise<void>;

  onModuleDestroy() {
    return this.running;
  }
}

@Module({ controllers: [HeldController], providers: [ShutdownHook] })
class TestModule {}

describe('GracefulExpressAdapter', () => {
  describe('closing a listening app', () => {
    let agent: Agent;
    let adapter: GracefulExpressAdapter;
    let app: INestApplication;
    let connections: Socket[];
    let held: Response[];
    let url: string;

    const start = async (drainTimeoutMs?: number, lingerMs?: number) => {
      adapter = new GracefulExpressAdapter(Logger, drainTimeoutMs, lingerMs);
      app = await NestFactory.create(TestModule, adapter, { logger: false });
      app.use('/ping', (_request: Request, response: Response) => response.send('pong'));
      await app.listen(0, '127.0.0.1');
      held = app.get(HeldController).held;
      url = await app.getUrl();
      const server = adapter.getHttpServer();
      connections = [];
      server.on('connection', (socket) => connections.push(socket));
      return server;
    };

    const request = (path: string, options: RequestOptions = { agent }) =>
      new Promise<IncomingMessage>((resolve, reject) => {
        get(new URL(path, url), options, resolve).on('error', reject);
      });

    const ping = async (options?: RequestOptions) => {
      const answer = await request('ping', options);
      await text(answer);
      return answer;
    };

    const holdShutdown = () => {
      let release: () => void = () => undefined;
      app.get(ShutdownHook).running = new Promise((resolve) => {
        release = resolve;
      });
      return release;
    };

    const stopTheClock = () =>
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] });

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
      const server = await start(undefined, 0);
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
      const server = await start(3_000, 0);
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
      expect(answer.headers.connection).toBe('close');
    });

    it('should also close a connection whose response said keep-alive before closing started', async () => {
      const server = await start(3_000, 0);
      server.keepAliveTimeout = 60_000;
      const response = request('held');
      await vi.waitFor(() => expect(held).toHaveLength(1));
      held[0].write('sent before, ');
      const answer = await response;

      const closing = app.close();
      await vi.waitFor(() => expect(server.listening).toBe(false));
      held[0].end('sent after');
      await expect(text(answer)).resolves.toBe('sent before, sent after');
      const answeredAt = performance.now();
      await closing;

      expect(performance.now() - answeredAt).toBeLessThan(2_000);
      expect(answer.headers.connection).toBe('keep-alive');
    });

    it('should serve a new request while a shutdown hook runs and tell its connection to close', async () => {
      await start(undefined, 0);
      const before = await ping();
      const release = holdShutdown();

      const closing = app.close();
      await vi.waitFor(() => expect(adapter.isClosing).toBe(true));
      const during = await ping();
      release();
      await closing;

      expect(before.headers.connection).toBe('keep-alive');
      expect(during.statusCode).toBe(200);
      expect(during.headers.connection).toBe('close');
      expect(connections).toHaveLength(1);
    });

    it('should serve new connections for 1 s by default and refuse them afterwards', async () => {
      await start();
      await ping();
      stopTheClock();

      const closing = app.close();
      await vi.advanceTimersByTimeAsync(999);
      await expect(ping({ agent: false })).resolves.toHaveProperty('statusCode', 200);
      await vi.advanceTimersByTimeAsync(1);
      await expect(ping({ agent: false })).rejects.toHaveProperty('code', 'ECONNREFUSED');
      await closing;
    });

    it('should leave an idle keep-alive connection open until it stops serving', async () => {
      const server = await start(undefined, 1_000);
      server.keepAliveTimeout = 60_000;
      await ping();
      stopTheClock();

      const closing = app.close();
      await vi.advanceTimersByTimeAsync(999);
      expect(connections[0].destroyed).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(connections[0].destroyed).toBe(true);
      await closing;
    });

    it('should stop serving early once the last connection is gone', async () => {
      const server = await start(undefined, 1_000);
      await ping();
      stopTheClock();

      const closing = app.close();
      await vi.advanceTimersByTimeAsync(500);
      expect(server.listening).toBe(true);
      agent.destroy();
      await new Promise((resolve) => connections[0].once('close', resolve));
      await vi.advanceTimersByTimeAsync(400);

      expect(server.listening).toBe(false);
      await closing;
    });

    it('should stop serving at once when no connection is open', async () => {
      const server = await start(undefined, 1_000);
      stopTheClock();

      const closing = app.close();
      await vi.advanceTimersByTimeAsync(0);

      expect(server.listening).toBe(false);
      await closing;
    });

    it('should stop serving at once after a shutdown hook that took longer', async () => {
      const server = await start(undefined, 1_000);
      await ping();
      const release = holdShutdown();
      stopTheClock();

      const closing = app.close();
      await vi.advanceTimersByTimeAsync(1_500);
      expect(server.listening).toBe(true);
      release();
      await vi.advanceTimersByTimeAsync(0);

      expect(server.listening).toBe(false);
      await closing;
    });

    it('should reset the connections still open after the drain timeout and warn about them', async () => {
      await start(200, 0);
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

    it('should not serve on for longer than the drain timeout', async () => {
      await start(200, 60_000);
      vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      const failure = request('held').catch((error: unknown) => error);
      await vi.waitFor(() => expect(held).toHaveLength(1));

      const startedAt = performance.now();
      await app.close();

      expect(performance.now() - startedAt).toBeLessThan(4_000);
      expect(await failure).toHaveProperty('code', 'ECONNRESET');
    });

    it('should give connections 10 s to finish by default, including the time it serves on', async () => {
      const server = await start();
      const warn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
      const failure = request('held').catch((error: unknown) => error);
      await vi.waitFor(() => expect(held).toHaveLength(1));
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });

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
      const server = await start(undefined, 0);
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
      await expect(new GracefulExpressAdapter(Logger).close()).resolves.toBeUndefined();
    });

    it('should resolve with an HTTP server that never listened', async () => {
      const adapter = new GracefulExpressAdapter(Logger);
      const app = await NestFactory.create(TestModule, adapter, { logger: false });

      await expect(app.close()).resolves.toBeUndefined();
      await expect(adapter.close()).resolves.toBeUndefined();
    });
  });

  describe('#isClosing', () => {
    it('should be true once the app has started to close', () => {
      const adapter = new GracefulExpressAdapter(Logger);
      expect(adapter.isClosing).toBe(false);

      adapter.beforeClose();

      expect(adapter.isClosing).toBe(true);
    });

    it('should be true once the adapter is closed directly', async () => {
      const adapter = new GracefulExpressAdapter(Logger);

      const closing = adapter.close();

      expect(adapter.isClosing).toBe(true);
      await closing;
    });
  });
});
