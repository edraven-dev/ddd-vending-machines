import type { ConfirmChannel, ConsumeMessage } from 'amqplib';
import { assertEventsExchange, assertSubscription, deadLetterQueueOf } from '../../lib/amqp/amqp.topology';
import { DEAD_LETTER_EXCHANGE_NAME, EXCHANGE_NAME, UNROUTED_QUEUE_NAME } from '../../lib/constants';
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

  const declare = (queue: string, retryOptions = retry) =>
    inspector.run(async (channel) => {
      await assertEventsExchange(channel);
      await assertSubscription(channel, { queue, routingKey: `event.${queue}` }, retryOptions);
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

  it('should keep a dead-letter queue declared by the previous version of the lib', async () => {
    await inspector.run(async (channel) => {
      await channel.assertExchange(DEAD_LETTER_EXCHANGE_NAME, 'direct', { durable: true });
      await channel.assertQueue(deadLetterQueueOf('q.legacy'), {
        durable: true,
        arguments: { 'x-queue-type': 'quorum', 'x-overflow': 'drop-head' },
      });
    });

    await expect(declare('q.legacy')).resolves.toBeUndefined();
  });

  it('should refuse to redeclare a subscription queue with a different delivery limit', async () => {
    await declare('q.changed');

    await expect(declare('q.changed', { ...retry, deliveryLimit: 3 })).rejects.toThrow(
      /PRECONDITION_FAILED.*x-delivery-limit/,
    );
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
