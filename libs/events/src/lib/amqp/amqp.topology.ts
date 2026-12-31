import type { Channel } from 'amqplib';
import type { AmqpOptions } from './amqp.options';
import {
  DEAD_LETTER_EXCHANGE_NAME,
  EXCHANGE_NAME,
  INCOMING_EXCHANGE_NAME,
  UNROUTED_EXCHANGE_NAME,
  UNROUTED_QUEUE_MAX_LENGTH,
  UNROUTED_QUEUE_NAME,
} from './constants';

export type TopologyChannel = Pick<Channel, 'assertExchange' | 'assertQueue' | 'bindQueue' | 'bindExchange'>;

export interface SubscriptionTopology {
  queue: string;
  routingKey: string;
}

export const deadLetterQueueOf = (queue: string): string => `${queue}.dlx`;

const deadLetterRoutingKeyOf = (queue: string): string => deadLetterQueueOf(queue).split('.').slice(1).join('.');

export const assertEventsExchange = async (channel: TopologyChannel): Promise<void> => {
  await channel.assertExchange(UNROUTED_EXCHANGE_NAME, 'fanout', { durable: true });
  await channel.assertQueue(UNROUTED_QUEUE_NAME, {
    durable: true,
    arguments: {
      'x-queue-type': 'quorum',
      'x-max-length': UNROUTED_QUEUE_MAX_LENGTH,
      'x-overflow': 'reject-publish',
    },
  });
  await channel.bindQueue(UNROUTED_QUEUE_NAME, UNROUTED_EXCHANGE_NAME, '');
  await channel.assertExchange(EXCHANGE_NAME, 'topic', { durable: true, alternateExchange: UNROUTED_EXCHANGE_NAME });
  // For the temporary queues. Bound to the exchange above, they would hide an event that no other queue takes
  await channel.assertExchange(INCOMING_EXCHANGE_NAME, 'topic', { durable: true });
  await channel.bindExchange(EXCHANGE_NAME, INCOMING_EXCHANGE_NAME, '#');
};

export const assertSubscription = async (
  channel: TopologyChannel,
  { queue, routingKey }: SubscriptionTopology,
  { retry, maxQueueLength }: Pick<AmqpOptions, 'retry' | 'maxQueueLength'>,
): Promise<void> => {
  const deadLetterQueue = deadLetterQueueOf(queue);
  const deadLetterRoutingKey = deadLetterRoutingKeyOf(queue);
  await channel.assertExchange(DEAD_LETTER_EXCHANGE_NAME, 'direct', { durable: true });
  await channel.assertQueue(deadLetterQueue, {
    durable: true,
    arguments: { 'x-queue-type': 'quorum', 'x-max-length': maxQueueLength, 'x-overflow': 'drop-head' },
  });
  await channel.bindQueue(deadLetterQueue, DEAD_LETTER_EXCHANGE_NAME, deadLetterRoutingKey);
  await channel.assertQueue(queue, {
    durable: true,
    deadLetterExchange: DEAD_LETTER_EXCHANGE_NAME,
    arguments: {
      'x-queue-type': 'quorum',
      'x-delivery-limit': retry.deliveryLimit,
      'x-dead-letter-routing-key': deadLetterRoutingKey,
      'x-dead-letter-strategy': 'at-least-once',
      'x-max-length': maxQueueLength,
      'x-overflow': 'reject-publish',
      'x-delayed-retry-type': 'failed',
      'x-delayed-retry-min': retry.minDelayMs,
      'x-delayed-retry-max': retry.maxDelayMs,
    },
  });
  await channel.bindQueue(queue, EXCHANGE_NAME, routingKey);
};

export const assertTemporaryQueue = async (channel: TopologyChannel, routingKey: string): Promise<string> => {
  const { queue } = await channel.assertQueue('', { exclusive: true, durable: false, autoDelete: true });
  await channel.bindQueue(queue, INCOMING_EXCHANGE_NAME, routingKey);
  return queue;
};
