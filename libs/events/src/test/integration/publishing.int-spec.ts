import type { AmqpService } from '../../lib/amqp/amqp.service';
import { assertSubscription } from '../../lib/amqp/amqp.topology';
import { EXCHANGE_NAME, UNROUTED_QUEUE_NAME } from '../../lib/amqp/constants';
import { Inspector, TestVhost } from './support/broker';
import { loggedWith, type Logs, muteLogs, sleep, startService, stopService } from './support/service';
import { TcpProxy } from './support/tcp-proxy';

describe('Publishing events to RabbitMQ', () => {
  const vhost = new TestVhost('events-int-publishing');
  const proxy = new TcpProxy();
  let inspector: Inspector;
  let service: AmqpService | undefined;
  let logs: Logs;

  const startReady = async (): Promise<AmqpService> => {
    service = await startService(vhost.url({ host: '127.0.0.1', port: proxy.port }));
    await service.onApplicationBootstrap();
    return service;
  };

  const stop = async () => {
    const running = service;
    service = undefined;
    await (running && stopService(running));
  };

  const bindQueue = (queue: string, routingKey: string) =>
    inspector.run(async (channel) => {
      await channel.assertQueue(queue, { durable: true, arguments: { 'x-queue-type': 'quorum' } });
      await channel.bindQueue(queue, EXCHANGE_NAME, routingKey);
    });

  const declareSubscription = (queue: string, routingKey: string, maxQueueLength: number) =>
    inspector.run((channel) =>
      assertSubscription(
        channel,
        { queue, routingKey },
        { retry: { deliveryLimit: 2, minDelayMs: 100, maxDelayMs: 300 }, maxQueueLength },
      ),
    );

  const messagesIn = (queue: string, count: number) =>
    vi.waitFor(async () => expect(await inspector.messageCount(queue)).toBe(count), { timeout: 5_000 });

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

  it('should declare the exchange itself and keep an event that no queue is bound for', async () => {
    const running = await startReady();

    await running.publish('event.nobody.listens', Buffer.from('orphan'));

    await messagesIn(UNROUTED_QUEUE_NAME, 1);
    const unrouted = await inspector.get(UNROUTED_QUEUE_NAME);
    assert(unrouted, 'the event should be in the unrouted queue');
    expect(unrouted.fields.routingKey).toBe('event.nobody.listens');
    expect(unrouted.content.toString()).toBe('orphan');
  });

  it('should also keep an event that only a listener hears', async () => {
    const heard: string[] = [];
    const running = await startReady();
    await new Promise<void>((onListening) => {
      running.listen({ routingKey: 'event.#', handler: (content) => void heard.push(content.toString()), onListening });
    });

    await running.publish('event.nobody.keeps', Buffer.from('heard'));

    await vi.waitFor(() => expect(heard).toStrictEqual(['heard']));
    await messagesIn(UNROUTED_QUEUE_NAME, 1);
  });

  it('should send persistent JSON with the id, type, time and sender of the event', async () => {
    const running = await startReady();
    await bindQueue('q.properties', 'event.properties');

    await running.publish('event.properties', Buffer.from('{}'), {
      messageId: 'event-1',
      type: 'test.properties',
      timestamp: 1_796_724_000,
    });

    await messagesIn('q.properties', 1);
    const message = await inspector.get('q.properties');
    assert(message, 'the event should be in the queue');
    expect(message.properties).toMatchObject({
      deliveryMode: 2,
      contentType: 'application/json',
      appId: 'int-test',
      messageId: 'event-1',
      type: 'test.properties',
      timestamp: 1_796_724_000,
    });
  });

  it('should fail within the publish timeout while the broker is unreachable, and publish again once it is back', async () => {
    const running = await startReady();
    await bindQueue('q.outage', 'event.outage');
    await proxy.stop();
    await vi.waitFor(() => expect(running.readiness()).not.toStrictEqual([]));

    const startedAt = Date.now();
    await expect(running.publish('event.outage', Buffer.from('lost'))).rejects.toThrow(
      'Publishing event.outage failed: timeout',
    );
    expect(Date.now() - startedAt).toBeLessThan(3_000);

    await proxy.start();
    await vi.waitFor(() => expect(running.readiness()).toStrictEqual([]), { timeout: 5_000 });
    await expect(running.publish('event.outage', Buffer.from('after'))).resolves.toBeUndefined();
    await messagesIn('q.outage', 1);
    const message = await inspector.get('q.outage');
    expect(message && message.content.toString()).toBe('after');
  });

  it('should ride out a short connection drop', async () => {
    const running = await startReady();
    await bindQueue('q.blip', 'event.blip');

    proxy.drop();
    await vi.waitFor(() => expect(running.readiness()).not.toStrictEqual([]));

    await expect(running.publish('event.blip', Buffer.from('during the drop'))).resolves.toBeUndefined();
    await messagesIn('q.blip', 1);
  });

  it('should fail a publish whose confirm is lost with the connection', async () => {
    const running = await startReady();
    await bindQueue('q.unconfirmed', 'event.unconfirmed');
    proxy.freeze();

    const publishing = running.publish('event.unconfirmed', Buffer.from('unconfirmed'));
    await sleep(200);
    proxy.drop();

    await expect(publishing).rejects.toThrow(/^Publishing event\.unconfirmed failed: (channel closed|timeout)/);
  });

  it('should fail a publish that a full queue refuses, and keep the events the queue holds', async () => {
    const running = await startReady();
    await declareSubscription('q.full', 'event.full', 1);

    await expect(running.publish('event.full', Buffer.from('first'))).resolves.toBeUndefined();
    await expect(running.publish('event.full', Buffer.from('second'))).resolves.toBeUndefined();
    await expect(running.publish('event.full', Buffer.from('third'))).rejects.toThrow(
      'Publishing event.full failed: message nacked',
    );

    await expect(inspector.messageCount('q.full')).resolves.toBe(2);
    const head = await inspector.get('q.full');
    expect(head && head.content.toString()).toBe('first');
  });

  it('should fail a publish that no queue is bound for once the unrouted queue is full', async () => {
    const running = await startReady();
    await inspector.run((channel) => channel.purgeQueue(UNROUTED_QUEUE_NAME));
    await vhost.setPolicy('unrouted-max-length', '^q\\.unrouted$', { 'max-length': 1 });
    onTestFinished(async () => {
      await vhost.deletePolicy('unrouted-max-length');
      await inspector.run((channel) => channel.purgeQueue(UNROUTED_QUEUE_NAME));
    });
    await vi.waitFor(async () =>
      expect(await vhost.effectivePolicy(UNROUTED_QUEUE_NAME)).toStrictEqual({ 'max-length': 1 }),
    );
    await expect(vhost.queueArguments(UNROUTED_QUEUE_NAME)).resolves.toMatchObject({ 'x-max-length': 100_000 });

    await expect(running.publish('event.nobody.listens', Buffer.from('first'))).resolves.toBeUndefined();
    await expect(running.publish('event.nobody.listens', Buffer.from('second'))).resolves.toBeUndefined();
    await expect(running.publish('event.nobody.listens', Buffer.from('third'))).rejects.toThrow(
      'Publishing event.nobody.listens failed: message nacked',
    );

    await expect(inspector.messageCount(UNROUTED_QUEUE_NAME)).resolves.toBe(2);
  });

  it('should name its connections after the app', async () => {
    const running = await startReady();

    await running.subscribe({ queue: 'q.named', routingKey: 'event.named', handler: () => undefined });

    await vi.waitFor(
      async () =>
        expect((await vhost.connectionNames()).sort()).toStrictEqual(['int-test:consumer', 'int-test:publisher']),
      { timeout: 15_000, interval: 500 },
    );
  });

  it('should log a failed connection attempt without the password', async () => {
    await proxy.stop();

    service = await startService(vhost.url({ host: '127.0.0.1', port: proxy.port, password: 'top-secret-password' }));
    await service.onApplicationBootstrap();

    expect(loggedWith(logs.error, `Connecting to amqp://127.0.0.1:${proxy.port}/events-int-publishing failed`)).toBe(
      true,
    );
    expect(JSON.stringify(logs.error.mock.calls)).not.toContain('top-secret-password');
  });
});
