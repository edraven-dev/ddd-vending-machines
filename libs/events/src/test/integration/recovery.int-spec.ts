import type { AmqpService } from '../../lib/amqp/amqp.service';
import { deadLetterQueueOf } from '../../lib/amqp/amqp.topology';
import { deferred } from '../../lib/amqp/amqp.util';
import { EXCHANGE_NAME, INCOMING_EXCHANGE_NAME } from '../../lib/amqp/constants';
import { Inspector, TestVhost } from './support/broker';
import {
  loggedWith,
  type Logs,
  muteLogs,
  type ServiceOverrides,
  sleep,
  startService,
  stopService,
  subscriptionTo,
} from './support/service';
import { TcpProxy } from './support/tcp-proxy';

describe('Recovering from connection loss and broker cancels', () => {
  const vhost = new TestVhost('events-int-recovery');
  const proxy = new TcpProxy();
  let inspector: Inspector;
  let service: AmqpService | undefined;
  let logs: Logs;

  const start = async (overrides: ServiceOverrides = {}): Promise<AmqpService> => {
    service = await startService(vhost.url({ host: '127.0.0.1', port: proxy.port }), overrides);
    return service;
  };

  const stop = async () => {
    const running = service;
    service = undefined;
    await (running && stopService(running));
  };

  const publish = (queue: string, body: string) => inspector.publish(INCOMING_EXCHANGE_NAME, `event.${queue}`, body);

  const consumerDisconnects = () =>
    logs.warn.mock.calls.filter(
      ([message, context]) =>
        context === 'AmqpConsumer' && typeof message === 'string' && message.startsWith('Disconnected'),
    );

  const waitForReconnect = async (running: AmqpService) => {
    await vi.waitFor(() => expect(running.readiness()).not.toStrictEqual([]), { timeout: 5_000 });
    await vi.waitFor(() => expect(running.readiness()).toStrictEqual([]), { timeout: 5_000 });
  };

  beforeAll(async () => {
    await vhost.create();
    inspector = await Inspector.open(vhost);
    await proxy.start();
  });

  beforeEach(() => {
    logs = muteLogs();
  });

  afterEach(async () => {
    await stop();
    proxy.reset();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await proxy.stop();
    await inspector.close();
    await vhost.delete();
  });

  it('should consume again after the connection drops', async () => {
    const handled: string[] = [];
    const running = await start();
    await running.subscribe(subscriptionTo('q.reconnect', (content) => void handled.push(content.toString())));

    proxy.drop();
    await waitForReconnect(running);
    await publish('q.reconnect', 'after');

    await vi.waitFor(() => expect(handled).toStrictEqual(['after']));
  });

  it('should listen again after the connection drops, and say so', async () => {
    const heard: string[] = [];
    const onListening = vi.fn<() => void>();
    const running = await start();
    running.listen({ routingKey: 'event.#', handler: (content) => void heard.push(content.toString()), onListening });
    await vi.waitFor(() => expect(onListening).toHaveBeenCalledOnce());

    proxy.drop();
    await vi.waitFor(() => expect(onListening).toHaveBeenCalledTimes(2), { timeout: 5_000 });
    await publish('heard', 'after');

    await vi.waitFor(() => expect(heard).toStrictEqual(['after']));
  });

  it('should settle a message only on the channel that delivered it, so that no other message is lost', async () => {
    const staleA = deferred();
    const releaseB = deferred();
    const invocations: string[] = [];
    const running = await start();
    await running.subscribe(
      subscriptionTo('q.stale', async (content) => {
        const body = content.toString();
        invocations.push(body);
        if (body === 'A' && invocations.filter((invocation) => invocation === 'A').length === 1) {
          await staleA.promise;
        }
        if (body === 'B') {
          await releaseB.promise;
        }
      }),
    );
    await publish('q.stale', 'X');
    await vi.waitFor(() => expect(invocations).toStrictEqual(['X']));
    await publish('q.stale', 'A');
    await vi.waitFor(() => expect(invocations).toStrictEqual(['X', 'A']));

    proxy.drop();
    await vi.waitFor(() => expect(invocations).toStrictEqual(['X', 'A', 'A']), { timeout: 5_000 });
    await publish('q.stale', 'B');
    await vi.waitFor(() => expect(invocations).toStrictEqual(['X', 'A', 'A', 'B']));
    staleA.resolve();
    await sleep(300);
    releaseB.resolve();
    await sleep(500);
    await stop();

    expect(invocations).toStrictEqual(['X', 'A', 'A', 'B']);
    await expect(inspector.messageCount('q.stale')).resolves.toBe(0);
    expect(loggedWith(logs.warn, 'unknown delivery tag')).toBe(false);
    expect(consumerDisconnects()).toHaveLength(1);
  });

  it('should return only the messages in flight when the connection drops', async () => {
    const stale = deferred();
    const handled = new Set<string>();
    let dropped = false;
    let invocations = 0;
    const running = await start({ prefetch: 2 });
    await running.subscribe(
      subscriptionTo('q.budget', async (content) => {
        invocations++;
        if (!dropped) {
          await stale.promise;
          return;
        }
        handled.add(content.toString());
      }),
    );
    for (let index = 0; index < 10; index++) {
      await publish('q.budget', `message ${index}`);
    }
    await vi.waitFor(() => expect(invocations).toBe(2));

    dropped = true;
    proxy.drop();

    await vi.waitFor(() => expect(handled.size).toBe(10), { timeout: 10_000 });
    stale.resolve();
    expect(invocations).toBe(12);
  });

  it('should consume a queue again after the broker cancels its consumer', async () => {
    const handled: string[] = [];
    const running = await start();
    await running.subscribe(subscriptionTo('q.deleted', (content) => void handled.push(content.toString())));

    await inspector.deleteQueue('q.deleted');

    await vi.waitFor(async () => expect(await inspector.queueExists('q.deleted')).toBe(true), { timeout: 5_000 });
    await vi.waitFor(() => expect(running.readiness()).toStrictEqual([]));
    await publish('q.deleted', 'after');
    await vi.waitFor(() => expect(handled).toStrictEqual(['after']));
    expect(loggedWith(logs.warn, 'The broker cancelled the consumer of q.deleted')).toBe(true);
  });

  it('should consume two cancelled queues again on the same connection', async () => {
    const running = await start();
    await running.subscribe(subscriptionTo('q.deleted-first', () => undefined));
    await running.subscribe(subscriptionTo('q.deleted-second', () => undefined));

    await Promise.all([inspector.deleteQueue('q.deleted-first'), inspector.deleteQueue('q.deleted-second')]);

    await vi.waitFor(
      async () => {
        expect(await inspector.queueExists('q.deleted-first')).toBe(true);
        expect(await inspector.queueExists('q.deleted-second')).toBe(true);
      },
      { timeout: 5_000 },
    );
    await vi.waitFor(() => expect(running.readiness()).toStrictEqual([]));
    expect(consumerDisconnects()).toHaveLength(0);
    await vi.waitFor(
      async () =>
        expect((await vhost.connectionNames()).sort()).toStrictEqual(['int-test:consumer', 'int-test:publisher']),
      { timeout: 15_000, interval: 500 },
    );
  });

  it("should recover when a handler outlives the broker's consumer timeout", { timeout: 30_000 }, async () => {
    await vhost.setPolicy('consumer-timeout', '^q\\.slow$', { 'consumer-timeout': 1_000 });
    const handled: string[] = [];
    let invocations = 0;
    const running = await start();
    await running.subscribe(
      subscriptionTo('q.slow', async (content) => {
        invocations++;
        if (invocations === 1) {
          await sleep(3_000);
        }
        handled.push(content.toString());
      }),
    );

    await publish('q.slow', 'slow');
    await vi.waitFor(() => expect(handled).toContain('slow'), { timeout: 20_000 });
    await vi.waitFor(() => expect(loggedWith(logs.warn, 'The broker cancelled the consumer of q.slow')).toBe(true), {
      timeout: 20_000,
    });
    await sleep(3_000);
    await publish('q.slow', 'later');
    await vi.waitFor(() => expect(handled).toContain('later'), { timeout: 10_000 });
    await stop();

    await expect(inspector.messageCount('q.slow')).resolves.toBe(0);
    await expect(inspector.messageCount(deadLetterQueueOf('q.slow'))).resolves.toBe(0);
  });

  it('should keep publishing when the broker refuses to declare a queue for a consumer', async () => {
    await inspector.run(async (channel) => {
      await channel.assertQueue('q.conflict', { durable: true, arguments: { 'x-queue-type': 'quorum' } });
    });
    const running = await start();

    await expect(running.subscribe(subscriptionTo('q.conflict', () => undefined))).rejects.toThrow(
      /PRECONDITION_FAILED/,
    );

    await inspector.run(async (channel) => {
      await channel.assertQueue('q.published', { durable: true, arguments: { 'x-queue-type': 'quorum' } });
      await channel.bindQueue('q.published', EXCHANGE_NAME, 'event.published');
    });
    await expect(running.publish('event.published', Buffer.from('still publishing'))).resolves.toBeUndefined();
    await vi.waitFor(async () => expect(await inspector.messageCount('q.published')).toBe(1));
  });

  it('should keep consuming when the broker refuses a publish', async () => {
    const handled: string[] = [];
    const running = await start();
    await running.subscribe(subscriptionTo('q.isolated', (content) => void handled.push(content.toString())));

    await inspector.deleteExchange(INCOMING_EXCHANGE_NAME);
    await expect(running.publish('event.q.isolated', Buffer.from('lost'))).rejects.toThrow(
      'Publishing event.q.isolated failed',
    );
    await inspector.publish('', 'q.isolated', 'straight to the queue');

    await vi.waitFor(() => expect(handled).toStrictEqual(['straight to the queue']));
    expect(consumerDisconnects()).toHaveLength(0);
  });
});
