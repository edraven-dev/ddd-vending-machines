import type { Channel } from 'amqplib';
import { assertEventsExchange, assertSubscription } from '../lib/amqp/amqp.topology';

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
  };
  const retry = { deliveryLimit: 15, minDelayMs: 2_000, maxDelayMs: 60_000 };
  const subscription = {
    queue: 'q.management.atm.balance-changed.head-office-balance',
    routingKey: 'event.atm.balance-changed',
  };

  beforeEach(() => {
    calls.length = 0;
  });

  describe('assertEventsExchange', () => {
    it('should declare the events exchange with an alternate exchange that keeps unrouted events', async () => {
      await assertEventsExchange(channel);

      expect(calls).toStrictEqual([
        ['assertExchange', 'ex.vending-machines.events.unrouted', 'fanout', { durable: true }],
        ['assertQueue', 'q.unrouted', { durable: true, arguments: { 'x-queue-type': 'quorum' } }],
        ['bindQueue', 'q.unrouted', 'ex.vending-machines.events.unrouted', ''],
        [
          'assertExchange',
          'ex.vending-machines.events',
          'topic',
          { durable: true, alternateExchange: 'ex.vending-machines.events.unrouted' },
        ],
      ]);
    });
  });

  describe('assertSubscription', () => {
    it('should declare the dead-letter queue as the previous version did, then the queue with broker-side retry', async () => {
      await assertSubscription(channel, subscription, retry);

      expect(calls).toStrictEqual([
        ['assertExchange', 'ex.vending-machines.events.dlx', 'direct', { durable: true }],
        [
          'assertQueue',
          'q.management.atm.balance-changed.head-office-balance.dlx',
          { durable: true, arguments: { 'x-queue-type': 'quorum', 'x-overflow': 'drop-head' } },
        ],
        [
          'bindQueue',
          'q.management.atm.balance-changed.head-office-balance.dlx',
          'ex.vending-machines.events.dlx',
          'management.atm.balance-changed.head-office-balance.dlx',
        ],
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
              'x-overflow': 'reject-publish',
              'x-delayed-retry-type': 'failed',
              'x-delayed-retry-min': 2_000,
              'x-delayed-retry-max': 60_000,
            },
          },
        ],
        [
          'bindQueue',
          'q.management.atm.balance-changed.head-office-balance',
          'ex.vending-machines.events',
          'event.atm.balance-changed',
        ],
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

      const declaring = assertSubscription(channel, subscription, retry);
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

      await expect(assertSubscription(channel, subscription, retry)).rejects.toBe(refusal);
      expect(channel.bindQueue).toHaveBeenCalledOnce();
    });
  });
});
