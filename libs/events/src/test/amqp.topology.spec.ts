import type { Channel } from 'amqplib';
import { resolveAmqpOptions } from '../lib/amqp/amqp.options';
import {
  assertEventsExchange,
  assertSubscription,
  assertTemporaryQueue,
  type TopologyChannel,
} from '../lib/amqp/amqp.topology';

describe('AMQP topology', () => {
  const calls: unknown[][] = [];
  const channel = {
    assertExchange: vi.fn<Channel['assertExchange']>(async (exchange, ...rest) => {
      calls.push(['assertExchange', exchange, ...rest]);
      return { exchange };
    }),
    assertQueue: vi.fn<Channel['assertQueue']>(async (queue, ...rest) => {
      calls.push(['assertQueue', queue, ...rest]);
      return { queue: queue ?? '', messageCount: 0, consumerCount: 0 };
    }),
    bindQueue: vi.fn<Channel['bindQueue']>(async (...args) => {
      calls.push(['bindQueue', ...args]);
      return {};
    }),
    bindExchange: vi.fn<Channel['bindExchange']>(async (...args) => {
      calls.push(['bindExchange', ...args]);
      return {};
    }),
  };
  const defaults = resolveAmqpOptions({ appName: 'test-app', url: 'amqp://localhost' });
  const subscription = {
    queue: 'q.management.atm.balance-changed.head-office-balance',
    routingKey: 'event.atm.balance-changed',
  };
  const deadLetterQueueDeclarations = (maxLength: number) => [
    ['assertExchange', 'ex.vending-machines.events.dlx', 'direct', { durable: true }],
    [
      'assertQueue',
      'q.management.atm.balance-changed.head-office-balance.dlx',
      {
        durable: true,
        arguments: { 'x-queue-type': 'quorum', 'x-max-length': maxLength, 'x-overflow': 'drop-head' },
      },
    ],
    [
      'bindQueue',
      'q.management.atm.balance-changed.head-office-balance.dlx',
      'ex.vending-machines.events.dlx',
      'management.atm.balance-changed.head-office-balance.dlx',
    ],
  ];
  const binding = [
    'bindQueue',
    'q.management.atm.balance-changed.head-office-balance',
    'ex.vending-machines.events',
    'event.atm.balance-changed',
  ];

  beforeEach(() => {
    calls.length = 0;
  });

  describe('assertEventsExchange', () => {
    it('should declare the events exchange with an alternate exchange that keeps unrouted events in a queue that refuses them when full', async () => {
      await assertEventsExchange(channel);

      expect(calls).toStrictEqual([
        ['assertExchange', 'ex.vending-machines.events.unrouted', 'fanout', { durable: true }],
        [
          'assertQueue',
          'q.unrouted',
          {
            durable: true,
            arguments: { 'x-queue-type': 'quorum', 'x-max-length': 100_000, 'x-overflow': 'reject-publish' },
          },
        ],
        ['bindQueue', 'q.unrouted', 'ex.vending-machines.events.unrouted', ''],
        [
          'assertExchange',
          'ex.vending-machines.events',
          'topic',
          { durable: true, alternateExchange: 'ex.vending-machines.events.unrouted' },
        ],
        ['assertExchange', 'ex.vending-machines.events.incoming', 'topic', { durable: true }],
        ['bindExchange', 'ex.vending-machines.events', 'ex.vending-machines.events.incoming', '#'],
      ]);
    });

    it('should take no options, so that every app declares the unrouted queue with the same limit', () => {
      expectTypeOf(assertEventsExchange).parameters.toEqualTypeOf<[TopologyChannel]>();
    });
  });

  describe('assertSubscription', () => {
    it('should declare a dead-letter queue that drops its oldest message when full, then the queue with broker-side retry, both with the default length limit', async () => {
      await assertSubscription(channel, subscription, defaults);

      expect(calls).toStrictEqual([
        ...deadLetterQueueDeclarations(100_000),
        [
          'assertQueue',
          'q.management.atm.balance-changed.head-office-balance',
          {
            durable: true,
            deadLetterExchange: 'ex.vending-machines.events.dlx',
            arguments: {
              'x-queue-type': 'quorum',
              'x-delivery-limit': 15,
              'x-dead-letter-routing-key': 'management.atm.balance-changed.head-office-balance.dlx',
              'x-dead-letter-strategy': 'at-least-once',
              'x-max-length': 100_000,
              'x-overflow': 'reject-publish',
              'x-delayed-retry-type': 'failed',
              'x-delayed-retry-min': 2_000,
              'x-delayed-retry-max': 60_000,
            },
          },
        ],
        binding,
      ]);
    });

    it('should give the queue the retry policy and the length limit it is configured with, and the dead-letter queue only the limit', async () => {
      await assertSubscription(channel, subscription, {
        retry: { deliveryLimit: 3, minDelayMs: 100, maxDelayMs: 500 },
        maxQueueLength: 7,
      });

      expect(calls).toStrictEqual([
        ...deadLetterQueueDeclarations(7),
        [
          'assertQueue',
          'q.management.atm.balance-changed.head-office-balance',
          {
            durable: true,
            deadLetterExchange: 'ex.vending-machines.events.dlx',
            arguments: {
              'x-queue-type': 'quorum',
              'x-delivery-limit': 3,
              'x-dead-letter-routing-key': 'management.atm.balance-changed.head-office-balance.dlx',
              'x-dead-letter-strategy': 'at-least-once',
              'x-max-length': 7,
              'x-overflow': 'reject-publish',
              'x-delayed-retry-type': 'failed',
              'x-delayed-retry-min': 100,
              'x-delayed-retry-max': 500,
            },
          },
        ],
        binding,
      ]);
    });

    it('should wait for each declaration before sending the next one', async () => {
      let release: () => void = () => undefined;
      channel.assertExchange.mockImplementationOnce(
        (exchange) =>
          new Promise((resolve) => {
            release = () => resolve({ exchange });
          }),
      );

      const declaring = assertSubscription(channel, subscription, defaults);
      await new Promise((resolve) => setImmediate(resolve));

      expect(channel.assertQueue).not.toHaveBeenCalled();
      release();
      await declaring;
      expect(channel.assertQueue).toHaveBeenCalledTimes(2);
    });

    it("should stop at the first declaration the broker refuses and pass on the broker's error", async () => {
      const refusal = new Error("PRECONDITION_FAILED - inequivalent arg 'x-delivery-limit'");
      channel.assertQueue.mockResolvedValueOnce({ queue: 'dlx', messageCount: 0, consumerCount: 0 });
      channel.assertQueue.mockRejectedValueOnce(refusal);

      await expect(assertSubscription(channel, subscription, defaults)).rejects.toBe(refusal);
      expect(channel.bindQueue).toHaveBeenCalledOnce();
    });
  });

  describe('assertTemporaryQueue', () => {
    it('should bind the queue to the exchange for incoming events, so that the next one still notices when no other queue takes an event', async () => {
      channel.assertQueue.mockResolvedValueOnce({ queue: 'amq.gen-1', messageCount: 0, consumerCount: 0 });

      await expect(assertTemporaryQueue(channel, 'event.#')).resolves.toBe('amq.gen-1');

      expect(channel.assertQueue).toHaveBeenCalledWith('', { exclusive: true, durable: false, autoDelete: true });
      expect(calls).toStrictEqual([['bindQueue', 'amq.gen-1', 'ex.vending-machines.events.incoming', 'event.#']]);
    });
  });
});
