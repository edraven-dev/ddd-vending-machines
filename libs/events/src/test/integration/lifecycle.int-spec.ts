import { Test } from '@nestjs/testing';
import { LoggerModule } from '@vending-machines/logger';
import { AmqpModule } from '../../lib/amqp/amqp.module';
import type { AmqpService } from '../../lib/amqp/amqp.service';
import { deferred } from '../../lib/amqp/amqp.util';
import { EXCHANGE_NAME } from '../../lib/amqp/constants';
import { Inspector, TestVhost } from './support/broker';
import {
  fastModuleOptions,
  muteLogs,
  type ServiceOverrides,
  sleep,
  startService,
  stopService,
  subscriptionTo,
} from './support/service';
import { TcpProxy } from './support/tcp-proxy';

describe('Starting and stopping against RabbitMQ', () => {
  const vhost = new TestVhost('events-int-lifecycle');
  const proxy = new TcpProxy();
  let inspector: Inspector;
  let service: AmqpService | undefined;

  const start = async (overrides: ServiceOverrides = {}): Promise<AmqpService> => {
    service = await startService(vhost.url({ host: '127.0.0.1', port: proxy.port }), overrides);
    return service;
  };

  const stop = async () => {
    const running = service;
    service = undefined;
    await (running && stopService(running));
  };

  const publish = (queue: string, body: string) => inspector.publish(EXCHANGE_NAME, `event.${queue}`, body);

  beforeAll(async () => {
    await vhost.create();
    inspector = await Inspector.open(vhost);
    await proxy.start();
  });

  beforeEach(() => {
    muteLogs();
  });

  afterEach(async () => {
    await stop();
    if (!proxy.running) {
      await proxy.start();
    }
    proxy.reset();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await proxy.stop();
    await inspector.close();
    await vhost.delete();
  });

  describe('starting', () => {
    it('should fail to initialise when the broker refuses the exchange declared by the previous version', async () => {
      const previous = new TestVhost('events-int-lifecycle-previous');
      await previous.create();
      const previousInspector = await Inspector.open(previous);
      await previousInspector.run((channel) => channel.assertExchange(EXCHANGE_NAME, 'topic', { durable: true }));
      await previousInspector.close();
      const module = await Test.createTestingModule({
        imports: [LoggerModule, AmqpModule.forRootAsync({ useFactory: () => fastModuleOptions(previous.url()) })],
      }).compile();

      await expect(module.init()).rejects.toThrow(/PRECONDITION_FAILED.*alternate-exchange/);

      await module.close();
      await previous.delete();
    });

    it("should fail to subscribe to a queue declared with other arguments, naming the broker's reason", async () => {
      await inspector.run((channel) =>
        channel.assertQueue('q.previous', { durable: true, arguments: { 'x-queue-type': 'quorum' } }),
      );

      const running = await start();

      await expect(running.subscribe(subscriptionTo('q.previous', () => undefined))).rejects.toThrow(
        /PRECONDITION_FAILED - inequivalent arg/,
      );
    });

    it('should start while the broker is unreachable and consume once it is back', async () => {
      await proxy.stop();
      const handled: string[] = [];
      const running = await start();
      const startedAt = Date.now();

      await running.onApplicationBootstrap();
      await running.subscribe(subscriptionTo('q.late', (content) => void handled.push(content.toString())));

      expect(Date.now() - startedAt).toBeLessThan(2_000);
      expect(running.readiness()).toStrictEqual([
        expect.stringMatching(/^publisher: connection failed: /),
        'q.late: not consuming',
      ]);
      await proxy.start();
      await vi.waitFor(() => expect(running.readiness()).toStrictEqual([]), { timeout: 5_000 });
      await publish('q.late', 'hello');
      await vi.waitFor(() => expect(handled).toStrictEqual(['hello']));
    });

    it('should start within the startup timeout while the broker does not answer', async () => {
      proxy.blackhole();
      const running = await start();
      const startedAt = Date.now();

      await running.onApplicationBootstrap();

      expect(Date.now() - startedAt).toBeLessThan(2_500);
      expect(running.readiness()).toStrictEqual([expect.stringMatching(/^publisher: /)]);
    });

    it("should report the broker's refusal when a subscription is first set up after a late connect", async () => {
      await proxy.stop();
      const running = await start();
      await running.onApplicationBootstrap();
      await running.subscribe(subscriptionTo('q.refused-later', () => undefined));
      await inspector.run((channel) =>
        channel.assertQueue('q.refused-later', { durable: true, arguments: { 'x-queue-type': 'quorum' } }),
      );

      await proxy.start();

      await vi.waitFor(
        () => expect(running.readiness().join('; ')).toMatch(/q\.refused-later: .*PRECONDITION_FAILED/),
        { timeout: 5_000 },
      );
    });
  });

  describe('stopping', () => {
    it('should let a running handler finish and ack its message before closing', async () => {
      const started = deferred();
      const release = deferred();
      const running = await start();
      await running.subscribe(
        subscriptionTo('q.finished', async () => {
          started.resolve();
          await release.promise;
        }),
      );
      await publish('q.finished', 'in flight');
      await started.promise;

      const stopping = stop();
      await sleep(200);
      release.resolve();
      await stopping;

      await expect(inspector.messageCount('q.finished')).resolves.toBe(0);
    });

    it('should give up on a stuck handler after the shutdown timeout and leave its message to the next consumer', async () => {
      const started = deferred();
      const running = await start();
      await running.subscribe(
        subscriptionTo('q.stuck', async () => {
          started.resolve();
          await new Promise<void>(() => undefined);
        }),
      );
      await publish('q.stuck', 'stuck');
      await started.promise;

      const startedAt = Date.now();
      await stop();
      expect(Date.now() - startedAt).toBeGreaterThanOrEqual(1_900);

      const handled: string[] = [];
      const next = await start();
      await next.subscribe(subscriptionTo('q.stuck', (content) => void handled.push(content.toString())));
      await vi.waitFor(() => expect(handled).toStrictEqual(['stuck']), { timeout: 5_000 });
    });

    it('should leave messages that were not delivered yet in the queue', async () => {
      const started = deferred();
      const release = deferred();
      const running = await start({ prefetch: 1 });
      await running.subscribe(
        subscriptionTo('q.remaining', async () => {
          started.resolve();
          await release.promise;
        }),
      );
      for (const body of ['one', 'two', 'three']) {
        await publish('q.remaining', body);
      }
      await started.promise;

      const stopping = stop();
      await sleep(200);
      release.resolve();
      await stopping;

      await expect(inspector.messageCount('q.remaining')).resolves.toBe(2);
    });

    it('should send a pending publish before closing', async () => {
      const running = await start();
      await running.onApplicationBootstrap();
      await inspector.run(async (channel) => {
        await channel.assertQueue('q.flushed', { durable: true, arguments: { 'x-queue-type': 'quorum' } });
        await channel.bindQueue('q.flushed', EXCHANGE_NAME, 'event.flushed');
      });

      const publishing = running.publish('event.flushed', Buffer.from('last words'));
      await stop();

      await expect(publishing).resolves.toBeUndefined();
      await vi.waitFor(async () => expect(await inspector.messageCount('q.flushed')).toBe(1));
    });
  });
});
