import type { ConfirmChannel, ConsumeMessage } from 'amqplib';
import type { AmqpOptions } from '../../lib/amqp/amqp.options';
import { assertEventsExchange, assertSubscription, deadLetterQueueOf } from '../../lib/amqp/amqp.topology';
import { deferred } from '../../lib/amqp/amqp.util';
import { DEAD_LETTER_EXCHANGE_NAME, EXCHANGE_NAME, UNROUTED_QUEUE_NAME } from '../../lib/amqp/constants';
import { Inspector, TestVhost } from './support/broker';

const retry = { deliveryLimit: 2, minDelayMs: 200, maxDelayMs: 1_000 };

interface Delivery {
  body: string;
  at: number;
  deliveryCount: unknown;
}

describe('Event topology on RabbitMQ', () => {
  const vhost = new TestVhost('events-int-topology');
  let inspector: Inspector;

  const declare = (queue: string, options: Partial<Pick<AmqpOptions, 'retry' | 'maxQueueLength'>> = {}) =>
    inspector.run(async (channel) => {
      await assertEventsExchange(channel);
      await assertSubscription(
        channel,
        { queue, routingKey: `event.${queue}` },
        { retry, maxQueueLength: 100_000, ...options },
      );
    });

  const consume = async (
    queue: string,
    settle: (channel: ConfirmChannel, message: ConsumeMessage, delivery: Delivery) => void,
    prefetch = 10,
  ) => {
    const channel = await inspector.openChannel();
    const deliveries: Delivery[] = [];
    await channel.prefetch(prefetch);
    await channel.consume(queue, (message) => {
      if (!message) {
        return;
      }
      const delivery = {
        body: message.content.toString(),
        at: Date.now(),
        deliveryCount: message.properties.headers?.['x-delivery-count'],
      };
      deliveries.push(delivery);
      settle(channel, message, delivery);
    });
    return { channel, deliveries };
  };

  const waitForMessages = (queue: string, count: number) =>
    vi.waitFor(async () => expect(await inspector.messageCount(queue)).toBe(count), { timeout: 10_000, interval: 100 });

  const peek = (queue: string): Promise<string | undefined> =>
    inspector.run(async (channel) => {
      const message = await channel.get(queue);
      if (!message) {
        return undefined;
      }
      channel.nack(message, false, true);
      return message.content.toString();
    });

  beforeAll(async () => {
    await vhost.create();
    inspector = await Inspector.open(vhost);
  });

  afterAll(async () => {
    await inspector.close();
    await vhost.delete();
  });

  it('should accept the subscription arguments, also when they are declared again', async () => {
    await declare('q.accepted');

    await expect(declare('q.accepted')).resolves.toBeUndefined();
  });

  it('should refuse a dead-letter queue that the previous version of the lib declared without a length limit', async () => {
    await inspector.run((channel) =>
      channel.assertQueue(deadLetterQueueOf('q.legacy'), {
        durable: true,
        arguments: { 'x-queue-type': 'quorum', 'x-overflow': 'drop-head' },
      }),
    );

    await expect(declare('q.legacy')).rejects.toThrow(/PRECONDITION_FAILED.*x-max-length.*q\.legacy\.dlx/);
  });

  it('should refuse to redeclare a subscription queue with a different delivery limit', async () => {
    await declare('q.changed');

    await expect(declare('q.changed', { retry: { ...retry, deliveryLimit: 3 } })).rejects.toThrow(
      /PRECONDITION_FAILED.*x-delivery-limit/,
    );
  });

  it('should limit the length of the subscription queue, of its dead-letter queue and of the unrouted queue', async () => {
    await declare('q.limited', { maxQueueLength: 5 });

    await expect(vhost.queueArguments('q.limited')).resolves.toStrictEqual({
      'x-queue-type': 'quorum',
      'x-dead-letter-exchange': DEAD_LETTER_EXCHANGE_NAME,
      'x-delivery-limit': 2,
      'x-dead-letter-routing-key': 'limited.dlx',
      'x-dead-letter-strategy': 'at-least-once',
      'x-max-length': 5,
      'x-overflow': 'reject-publish',
      'x-delayed-retry-type': 'failed',
      'x-delayed-retry-min': 200,
      'x-delayed-retry-max': 1_000,
    });
    await expect(vhost.queueArguments(deadLetterQueueOf('q.limited'))).resolves.toStrictEqual({
      'x-queue-type': 'quorum',
      'x-max-length': 5,
      'x-overflow': 'drop-head',
    });
    await expect(vhost.queueArguments(UNROUTED_QUEUE_NAME)).resolves.toStrictEqual({
      'x-queue-type': 'quorum',
      'x-max-length': 100_000,
      'x-overflow': 'reject-publish',
    });
  });

  it('should refuse to redeclare a subscription queue with a different length limit', async () => {
    await declare('q.resized');

    await expect(declare('q.resized', { maxQueueLength: 5 })).rejects.toThrow(/PRECONDITION_FAILED.*x-max-length/);
  });

  it('should refuse a subscription queue that the previous version of the lib declared without a length limit', async () => {
    await inspector.run((channel) =>
      channel.assertQueue('q.unlimited', {
        durable: true,
        deadLetterExchange: DEAD_LETTER_EXCHANGE_NAME,
        arguments: {
          'x-queue-type': 'quorum',
          'x-delivery-limit': retry.deliveryLimit,
          'x-dead-letter-routing-key': 'unlimited.dlx',
          'x-dead-letter-strategy': 'at-least-once',
          'x-overflow': 'reject-publish',
          'x-delayed-retry-type': 'failed',
          'x-delayed-retry-min': retry.minDelayMs,
          'x-delayed-retry-max': retry.maxDelayMs,
        },
      }),
    );

    await expect(declare('q.unlimited')).rejects.toThrow(/PRECONDITION_FAILED.*x-max-length/);
  });

  it('should refuse an unrouted queue that the previous version of the lib declared without a length limit', async () => {
    const previous = new TestVhost('events-int-topology-previous');
    await previous.create();
    const previousInspector = await Inspector.open(previous);
    await previousInspector.run((channel) =>
      channel.assertQueue(UNROUTED_QUEUE_NAME, { durable: true, arguments: { 'x-queue-type': 'quorum' } }),
    );

    await expect(previousInspector.run(assertEventsExchange)).rejects.toThrow(/PRECONDITION_FAILED.*x-max-length/);

    await previousInspector.close();
    await previous.delete();
  });

  it('should redeliver a rejected message after a growing delay and dead-letter it past the delivery limit', async () => {
    await declare('q.poison');
    const { channel, deliveries } = await consume('q.poison', (consumer, message) => consumer.reject(message, true));

    await inspector.publish(EXCHANGE_NAME, 'event.q.poison', 'poison', { messageId: 'poison-1', type: 'test.poison' });
    await waitForMessages(deadLetterQueueOf('q.poison'), 1);
    await channel.close();

    expect(deliveries.map(({ deliveryCount }) => deliveryCount)).toEqual([undefined, 1, 2]);
    const [first, second, third] = deliveries.map(({ at }) => at);
    assert(first !== undefined && second !== undefined && third !== undefined, 'three deliveries expected');
    expect(second - first).toBeGreaterThanOrEqual(150);
    expect(third - second).toBeGreaterThanOrEqual(350);
    const deadLetter = await inspector.get(deadLetterQueueOf('q.poison'));
    assert(deadLetter, 'the message should be in the dead-letter queue');
    expect(deadLetter.content.toString()).toBe('poison');
    expect(deadLetter.properties.messageId).toBe('poison-1');
    expect(deadLetter.properties.type).toBe('test.poison');
    expect(deadLetter.properties.headers?.['x-first-death-reason']).toBe('delivery_limit');
    await expect(inspector.messageCount('q.poison')).resolves.toBe(0);
  });

  it('should dead-letter a message rejected without requeueing at once', async () => {
    await declare('q.invalid');
    const { channel, deliveries } = await consume('q.invalid', (consumer, message) => consumer.reject(message, false));

    await inspector.publish(EXCHANGE_NAME, 'event.q.invalid', 'not an event');
    await waitForMessages(deadLetterQueueOf('q.invalid'), 1);
    await channel.close();

    expect(deliveries).toHaveLength(1);
    const deadLetter = await inspector.get(deadLetterQueueOf('q.invalid'));
    assert(deadLetter, 'the message should be in the dead-letter queue');
    expect(deadLetter.properties.headers?.['x-first-death-reason']).toBe('rejected');
  });

  it('should deliver the next message while a rejected one waits for its retry', async () => {
    await declare('q.delayed');
    await inspector.publish(EXCHANGE_NAME, 'event.q.delayed', 'first');
    await inspector.publish(EXCHANGE_NAME, 'event.q.delayed', 'second');
    let rejected = false;

    const { channel, deliveries } = await consume(
      'q.delayed',
      (consumer, message, { body }) => {
        if (body === 'first' && !rejected) {
          rejected = true;
          consumer.reject(message, true);
          return;
        }
        consumer.ack(message);
      },
      1,
    );

    await vi.waitFor(() => expect(deliveries.map(({ body }) => body)).toEqual(['first', 'second', 'first']), {
      timeout: 5_000,
    });
    await channel.close();
  });

  it('should redeliver a message requeued into a full queue after the retry delay, without dead-lettering it', async () => {
    await declare('q.full-requeue', { maxQueueLength: 1 });
    const held = deferred<ConsumeMessage>();
    const { channel, deliveries } = await consume(
      'q.full-requeue',
      (consumer, message, { body, deliveryCount }) => {
        if (body === 'first' && deliveryCount === undefined) {
          held.resolve(message);
          return;
        }
        consumer.ack(message);
      },
      1,
    );
    await inspector.publish(EXCHANGE_NAME, 'event.q.full-requeue', 'first');
    const first = await held.promise;
    await inspector.publish(EXCHANGE_NAME, 'event.q.full-requeue', 'second');
    await inspector.publish(EXCHANGE_NAME, 'event.q.full-requeue', 'third');
    await expect(inspector.publish(EXCHANGE_NAME, 'event.q.full-requeue', 'refused')).rejects.toThrow('message nacked');

    const requeuedAt = Date.now();
    channel.reject(first, true);

    await vi.waitFor(() => expect(deliveries).toHaveLength(4), { timeout: 5_000 });
    await channel.close();
    expect(deliveries.map(({ body }) => body).toSorted()).toStrictEqual(['first', 'first', 'second', 'third']);
    const redelivery = deliveries.find(({ body, deliveryCount }) => body === 'first' && deliveryCount === 1);
    assert(redelivery, 'the requeued message should be delivered again with a delivery count of 1');
    expect(redelivery.at - requeuedAt).toBeGreaterThanOrEqual(150);
    await expect(inspector.messageCount(deadLetterQueueOf('q.full-requeue'))).resolves.toBe(0);
    await expect(inspector.messageCount('q.full-requeue')).resolves.toBe(0);
  });

  it('should dead-letter a message rejected from a full queue, and accept a publish again once the queue has room', async () => {
    await declare('q.full-reject', { maxQueueLength: 1 });
    await inspector.publish(EXCHANGE_NAME, 'event.q.full-reject', 'first');
    await inspector.publish(EXCHANGE_NAME, 'event.q.full-reject', 'second');
    await expect(inspector.publish(EXCHANGE_NAME, 'event.q.full-reject', 'refused')).rejects.toThrow('message nacked');

    await inspector.run(async (channel) => {
      const message = await channel.get('q.full-reject');
      assert(message, 'the queue should hold a message');
      channel.reject(message, false);
    });

    await waitForMessages(deadLetterQueueOf('q.full-reject'), 1);
    await vi.waitFor(() => inspector.publish(EXCHANGE_NAME, 'event.q.full-reject', 'third'), { timeout: 5_000 });
    const deadLetter = await inspector.get(deadLetterQueueOf('q.full-reject'));
    assert(deadLetter, 'the message should be in the dead-letter queue');
    expect(deadLetter.content.toString()).toBe('first');
    expect(deadLetter.properties.headers?.['x-first-death-reason']).toBe('rejected');
    await expect(inspector.messageCount('q.full-reject')).resolves.toBe(2);
  });

  it('should drop the oldest dead letter once the dead-letter queue is full, and keep the subscription queue working', async () => {
    const queue = 'q.full-dead-letters';
    await declare(queue, { maxQueueLength: 1 });
    const { channel } = await consume(queue, (consumer, message) => consumer.reject(message, false));

    for (const body of ['first', 'second', 'third']) {
      await inspector.publish(EXCHANGE_NAME, `event.${queue}`, body);
    }

    await vi.waitFor(async () => expect(await peek(deadLetterQueueOf(queue))).toBe('third'), { timeout: 5_000 });
    await expect(inspector.messageCount(deadLetterQueueOf(queue))).resolves.toBe(1);
    await channel.close();
    await expect(inspector.messageCount(queue)).resolves.toBe(0);
    await expect(inspector.publish(EXCHANGE_NAME, `event.${queue}`, 'fourth')).resolves.toBeUndefined();
    await expect(inspector.messageCount(queue)).resolves.toBe(1);
  });

  it('should keep an event that no queue is bound for in the unrouted queue', async () => {
    await inspector.run(assertEventsExchange);

    await inspector.publish(EXCHANGE_NAME, 'event.nobody.listens', 'orphan');

    await waitForMessages(UNROUTED_QUEUE_NAME, 1);
    const unrouted = await inspector.get(UNROUTED_QUEUE_NAME);
    assert(unrouted, 'the message should be in the unrouted queue');
    expect(unrouted.fields.routingKey).toBe('event.nobody.listens');
    expect(unrouted.content.toString()).toBe('orphan');
  });
});
