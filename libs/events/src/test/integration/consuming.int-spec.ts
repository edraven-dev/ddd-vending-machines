import type { AmqpService } from '../../lib/amqp/amqp.service';
import { deadLetterQueueOf } from '../../lib/amqp/amqp.topology';
import { deferred } from '../../lib/amqp/amqp.util';
import { INCOMING_EXCHANGE_NAME } from '../../lib/amqp/constants';
import { InvalidEventError } from '../../lib/invalid-event.error';
import { Inspector, TestVhost } from './support/broker';
import { muteLogs, type ServiceOverrides, sleep, startService, stopService, subscriptionTo } from './support/service';

describe('Consuming events from RabbitMQ', () => {
  const vhost = new TestVhost('events-int-consuming');
  let inspector: Inspector;
  let service: AmqpService | undefined;

  const start = async (overrides: ServiceOverrides = {}): Promise<AmqpService> => {
    service = await startService(vhost.url(), overrides);
    return service;
  };

  const stop = async () => {
    const running = service;
    service = undefined;
    await (running && stopService(running));
  };

  const publish = (queue: string, body: string, options = {}) =>
    inspector.publish(INCOMING_EXCHANGE_NAME, `event.${queue}`, body, options);

  const deadLetterOf = async (queue: string) => {
    await vi.waitFor(async () => expect(await inspector.messageCount(deadLetterQueueOf(queue))).toBe(1), {
      timeout: 5_000,
    });
    const deadLetter = await inspector.get(deadLetterQueueOf(queue));
    assert(deadLetter, `${queue} should have a dead-lettered message`);
    return deadLetter;
  };

  beforeAll(async () => {
    await vhost.create();
    inspector = await Inspector.open(vhost);
  });

  beforeEach(() => {
    muteLogs();
  });

  afterEach(async () => {
    await stop();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await inspector.close();
    await vhost.delete();
  });

  it('should ack a handled message, so that it is gone even after the consumer reconnects', async () => {
    const handled: string[] = [];
    const consumer = await start();
    await consumer.subscribe(subscriptionTo('q.acked', (content) => void handled.push(content.toString())));

    await publish('q.acked', 'one');
    await vi.waitFor(() => expect(handled).toStrictEqual(['one']));
    await stop();

    await expect(inspector.messageCount('q.acked')).resolves.toBe(0);
  });

  it('should give a message to the listener of every instance', async () => {
    const heard: string[] = [];
    const instances = [await start(), await startService(vhost.url())];
    await Promise.all(
      instances.map(
        (instance, index) =>
          new Promise<void>((onListening) => {
            const handler = (content: Buffer) => void heard.push(`${index}: ${content.toString()}`);
            instance.listen({ routingKey: 'event.#', handler, onListening });
          }),
      ),
    );

    await publish('heard', 'one');
    await vi.waitFor(() => expect(heard.toSorted()).toStrictEqual(['0: one', '1: one']));
    await stopService(instances[1]);
  });

  it('should retry a failing message with a growing delay until it succeeds', async () => {
    const attempts: number[] = [];
    const consumer = await start();
    await consumer.subscribe(
      subscriptionTo('q.retried', () => {
        attempts.push(Date.now());
        if (attempts.length < 3) {
          throw new Error('database unavailable');
        }
      }),
    );

    await publish('q.retried', 'event');
    await vi.waitFor(() => expect(attempts).toHaveLength(3), { timeout: 5_000 });
    await sleep(500);

    expect(attempts).toHaveLength(3);
    const [first, second, third] = attempts;
    assert(first !== undefined && second !== undefined && third !== undefined, 'three attempts expected');
    expect(second - first).toBeGreaterThanOrEqual(90);
    expect(third - second).toBeGreaterThanOrEqual(190);
    await expect(inspector.messageCount(deadLetterQueueOf('q.retried'))).resolves.toBe(0);
  });

  it('should dead-letter a message that still fails at the delivery limit, keeping its body and properties', async () => {
    let attempts = 0;
    const consumer = await start();
    await consumer.subscribe(
      subscriptionTo('q.poison', () => {
        attempts++;
        throw new Error('bug');
      }),
    );

    await publish('q.poison', 'poison', { messageId: 'event-1', type: 'test.poison' });
    const deadLetter = await deadLetterOf('q.poison');

    expect(attempts).toBe(3);
    expect(deadLetter.content.toString()).toBe('poison');
    expect(deadLetter.properties.messageId).toBe('event-1');
    expect(deadLetter.properties.type).toBe('test.poison');
    expect(deadLetter.properties.headers?.['x-first-death-reason']).toBe('delivery_limit');
  });

  it('should dead-letter an invalid event at once', async () => {
    let attempts = 0;
    const consumer = await start();
    await consumer.subscribe(
      subscriptionTo('q.invalid', () => {
        attempts++;
        throw new InvalidEventError('not an event');
      }),
    );

    await publish('q.invalid', 'not an event');
    const deadLetter = await deadLetterOf('q.invalid');

    expect(attempts).toBe(1);
    expect(deadLetter.properties.headers?.['x-first-death-reason']).toBe('rejected');
  });

  it('should hand over the next message while a failed one waits for its retry', async () => {
    const handled: string[] = [];
    let failed = false;
    const consumer = await start({ prefetch: 1, retry: { minDelayMs: 300, maxDelayMs: 300 } });
    await consumer.subscribe(
      subscriptionTo('q.delayed', (content) => {
        const body = content.toString();
        handled.push(body);
        if (body === 'first' && !failed) {
          failed = true;
          throw new Error('retry me');
        }
      }),
    );

    await publish('q.delayed', 'first');
    await publish('q.delayed', 'second');

    await vi.waitFor(() => expect(handled).toStrictEqual(['first', 'second', 'first']), { timeout: 5_000 });
  });

  it('should run no more handlers at a time than the prefetch allows', async () => {
    const release = deferred();
    let running = 0;
    let mostRunning = 0;
    let handled = 0;
    const consumer = await start({ prefetch: 5 });
    await consumer.subscribe(
      subscriptionTo('q.bounded', async () => {
        running++;
        mostRunning = Math.max(mostRunning, running);
        await release.promise;
        running--;
        handled++;
      }),
    );

    for (let index = 0; index < 40; index++) {
      await publish('q.bounded', `message ${index}`);
    }

    await vi.waitFor(() => expect(running).toBe(5));
    await sleep(300);
    expect(running).toBe(5);
    release.resolve();
    await vi.waitFor(() => expect(handled).toBe(40), { timeout: 10_000 });
    expect(mostRunning).toBe(5);
  });
});
