import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { type SpanContext, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { LoggerModule } from '@vending-machines/logger';
import type { MockInstance } from 'vitest';
import type { Replies } from 'amqplib';
import { recordSpans } from '../../../../tools/vitest/record-spans';
import { AmqpConsumer, type Listener, type Subscription } from '../lib/amqp/amqp-consumer';
import { AMQP_OPTIONS, type AmqpOptions, resolveAmqpOptions } from '../lib/amqp/amqp.options';
import { deferred } from '../lib/amqp/amqp.util';
import { InvalidEventError } from '../lib/invalid-event.error';
import {
  aMessage,
  brokerRefusal,
  connections,
  FakeChannel,
  fakeConnect,
  illegalOperation,
  lastConnection,
  settled,
} from './support/fake-amqp';

vi.mock('amqp-connection-manager', async () => ({ connect: (await import('./support/fake-amqp')).fakeConnect }));

const options = resolveAmqpOptions({
  appName: 'test-app',
  url: 'amqp://user:secret@localhost:5672/vhost',
  startupTimeoutMs: 1_000,
  shutdownTimeoutMs: 1_000,
});
const context = 'AmqpConsumer';

const aSubscription = (queue: string, handler: Subscription['handler'] = async () => undefined): Subscription => ({
  queue,
  routingKey: `event.${queue}`,
  handler,
});

const declarationsOf = (queue: string): string[] => [
  'assertExchange ex.vending-machines.events.unrouted',
  'assertQueue q.unrouted',
  'bindQueue q.unrouted',
  'assertExchange ex.vending-machines.events',
  'assertExchange ex.vending-machines.events.incoming',
  'bindExchange ex.vending-machines.events',
  'assertExchange ex.vending-machines.events.dlx',
  `assertQueue ${queue}.dlx`,
  `bindQueue ${queue}.dlx`,
  `assertQueue ${queue}`,
  `bindQueue ${queue}`,
  `consume ${queue}`,
];

describe('AmqpConsumer', () => {
  const spans = recordSpans();
  let consumer: AmqpConsumer;
  let logWarn: MockInstance<typeof Logger.warn>;
  let logError: MockInstance<typeof Logger.error>;

  const createConsumer = async (overrides: Partial<AmqpOptions> = {}): Promise<AmqpConsumer> => {
    const module = await Test.createTestingModule({
      imports: [LoggerModule],
      providers: [AmqpConsumer, { provide: AMQP_OPTIONS, useValue: { ...options, ...overrides } }],
    }).compile();
    return module.get(AmqpConsumer);
  };

  const connectWith = async (...subscriptions: Subscription[]): Promise<FakeChannel> => {
    const subscribing = Promise.all(subscriptions.map((subscription) => consumer.subscribe(subscription)));
    const channel = await lastConnection().connect();
    await subscribing;
    return channel;
  };

  const consumeCallbackOf = (channel: FakeChannel) => {
    const [call] = channel.consume.mock.calls;
    if (!call) {
      throw new Error('Nothing was consumed');
    }
    return call[1];
  };

  beforeEach(async () => {
    connections.length = 0;
    consumer = await createConsumer();
    vi.spyOn(Logger, 'log').mockImplementation(() => undefined);
    logWarn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
    logError = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    vi.useRealTimers();
    await consumer.close();
    vi.restoreAllMocks();
  });

  describe('#subscribe', () => {
    it('should open no connection while nothing subscribes', () => {
      expect(fakeConnect).not.toHaveBeenCalled();
    });

    it('should open one connection, named after the app, for every subscription', async () => {
      await connectWith(aSubscription('q.first'), aSubscription('q.second'));

      expect(fakeConnect).toHaveBeenCalledOnce();
      expect(fakeConnect).toHaveBeenCalledWith('amqp://user:secret@localhost:5672/vhost', {
        heartbeatIntervalInSeconds: 5,
        reconnectTimeInSeconds: 5,
        connectionOptions: { timeout: 5_000, clientProperties: { connection_name: 'test-app:consumer' } },
      });
      expect(lastConnection().wrapper.options).toMatchObject({ name: 'consumer', confirm: false });
    });

    it('should refuse a second subscription to the same queue', async () => {
      await connectWith(aSubscription('q.first'));

      await expect(consumer.subscribe(aSubscription('q.first'))).rejects.toThrow('q.first already has a subscription');
    });

    it('should set the prefetch once before consuming, then declare and consume each queue in turn', async () => {
      const channel = await connectWith(aSubscription('q.first'), aSubscription('q.second'));

      expect(channel.prefetch.mock.calls).toStrictEqual([[10]]);
      expect(channel.calls).toStrictEqual(['prefetch 10', ...declarationsOf('q.first'), ...declarationsOf('q.second')]);
    });

    it('should limit the length of each queue it declares for a subscription to the configured value', async () => {
      consumer = await createConsumer({ maxQueueLength: 7 });

      const channel = await connectWith(aSubscription('q.first'));

      expect(channel.assertQueue).toHaveBeenCalledWith(
        'q.first',
        expect.objectContaining({ arguments: expect.objectContaining({ 'x-max-length': 7 }) }),
      );
      expect(channel.assertQueue).toHaveBeenCalledWith(
        'q.unrouted',
        expect.objectContaining({ arguments: expect.objectContaining({ 'x-max-length': 100_000 }) }),
      );
    });

    it('should set a subscription up at once when the channel is already up', async () => {
      const channel = await connectWith(aSubscription('q.first'));

      await consumer.subscribe(aSubscription('q.late'));

      expect(channel.consumes('q.late')).toBe(true);
      expect(consumer.readiness()).toStrictEqual([]);
    });

    it('should reject and forget a subscription that the broker refuses', async () => {
      const channel = await connectWith(aSubscription('q.first'));
      const refusal = brokerRefusal();
      channel.assertQueue.mockRejectedValueOnce(refusal);

      await expect(consumer.subscribe(aSubscription('q.refused'))).rejects.toBe(refusal);
      await expect(consumer.subscribe(aSubscription('q.refused'))).resolves.toBeUndefined();
    });

    it('should keep a subscription that failed for another reason than a broker refusal', async () => {
      const channel = await connectWith(aSubscription('q.first'));
      channel.consume.mockRejectedValueOnce(illegalOperation());

      await expect(consumer.subscribe(aSubscription('q.interrupted'))).resolves.toBeUndefined();
      expect(consumer.readiness()).toStrictEqual(['q.interrupted: Channel closed']);
    });

    it('should wait for the first connection to set the subscription up', async () => {
      let subscribed = false;
      const subscribing = consumer.subscribe(aSubscription('q.first')).then(() => {
        subscribed = true;
      });
      await settled();
      expect(subscribed).toBe(false);

      const channel = await lastConnection().connect();
      await subscribing;

      expect(channel.consumes('q.first')).toBe(true);
    });

    it('should reject when the broker refuses the first setup', async () => {
      const refusal = brokerRefusal();
      const channel = new FakeChannel();
      channel.assertQueue.mockRejectedValueOnce(refusal);
      const subscribing = consumer.subscribe(aSubscription('q.first'));

      await lastConnection().connect(channel);

      await expect(subscribing).rejects.toBe(refusal);
    });

    it('should stop waiting when the first connection attempt fails and set the subscription up on the next connect', async () => {
      const subscribing = consumer.subscribe(aSubscription('q.first'));
      lastConnection().failToConnect();
      await subscribing;
      expect(consumer.readiness()).toStrictEqual(['q.first: not consuming']);

      const channel = await lastConnection().connect();

      expect(channel.consumes('q.first')).toBe(true);
      expect(consumer.readiness()).toStrictEqual([]);
    });

    it('should stop waiting at a startup deadline shared by every subscription', async () => {
      vi.useFakeTimers();
      const resolved: string[] = [];
      const first = consumer.subscribe(aSubscription('q.first')).then(() => resolved.push('q.first'));
      await vi.advanceTimersByTimeAsync(600);
      const second = consumer.subscribe(aSubscription('q.second')).then(() => resolved.push('q.second'));
      await vi.advanceTimersByTimeAsync(399);
      expect(resolved).toStrictEqual([]);

      await vi.advanceTimersByTimeAsync(1);
      await Promise.all([first, second]);

      expect(resolved).toStrictEqual(['q.first', 'q.second']);
    });

    it('should refuse new subscriptions once draining has started', async () => {
      await consumer.drain();

      await expect(consumer.subscribe(aSubscription('q.first'))).rejects.toThrow(
        'Subscribing to q.first failed: the consumer is closed',
      );
    });
  });

  describe('handling a message', () => {
    it('should hand the content to the handler, then ack the message on the channel that delivered it', async () => {
      const handler = vi.fn<Subscription['handler']>(async () => undefined);
      const channel = await connectWith(aSubscription('q.first', handler));

      const message = channel.deliver('q.first', 'payload');

      await vi.waitFor(() => expect(channel.ack).toHaveBeenCalledWith(message));
      expect(handler).toHaveBeenCalledWith(Buffer.from('payload'));
      expect(channel.reject).not.toHaveBeenCalled();
    });

    it('should ack on the channel that delivered the message after a reconnect, never on the new channel', async () => {
      const gate = deferred();
      const first = await connectWith(aSubscription('q.first', () => gate.promise));
      first.deliver('q.first');
      lastConnection().disconnect(first);
      const second = await lastConnection().connect();

      gate.resolve();

      await vi.waitFor(() => expect(first.ack).toHaveBeenCalledOnce());
      expect(second.ack).not.toHaveBeenCalled();
      expect(logError).not.toHaveBeenCalled();
    });

    it('should reject on the channel that delivered the message after a reconnect, never on the new channel', async () => {
      const gate = deferred();
      const first = await connectWith(aSubscription('q.first', () => gate.promise));
      first.deliver('q.first');
      lastConnection().disconnect(first);
      const second = await lastConnection().connect();

      gate.reject(new Error('database unavailable'));

      await vi.waitFor(() => expect(first.reject).toHaveBeenCalledOnce());
      expect(second.reject).not.toHaveBeenCalled();
    });

    it.each<[string, Subscription['handler']]>([
      [
        'rejects with an error',
        async () => {
          throw new Error('database unavailable');
        },
      ],
      [
        'throws synchronously',
        () => {
          throw new Error('bug');
        },
      ],
      ['rejects with something that is not an error', () => Promise.reject(new Map([['reason', 'unknown']]))],
    ])('should requeue a message when the handler %s', async (_case, handler) => {
      const channel = await connectWith(aSubscription('q.first', handler));

      const message = channel.deliver('q.first');

      await vi.waitFor(() => expect(channel.reject).toHaveBeenCalledWith(message, true));
      expect(channel.ack).not.toHaveBeenCalled();
    });

    it('should dead-letter an invalid event at once', async () => {
      const channel = await connectWith(
        aSubscription('q.first', () => {
          throw new InvalidEventError('not an event');
        }),
      );

      const message = channel.deliver('q.first');

      await vi.waitFor(() => expect(channel.reject).toHaveBeenCalledWith(message, false));
    });

    it('should log the queue, message id, type and delivery count of a message that failed', async () => {
      const channel = await connectWith(
        aSubscription('q.first', async () => {
          throw new Error('database unavailable');
        }),
      );

      channel.deliver('q.first', 'event', {
        messageId: 'event-1',
        type: 'atm.balance-changed',
        headers: { 'x-delivery-count': 3 },
      });

      await vi.waitFor(() =>
        expect(logError).toHaveBeenCalledWith(
          'Handling a message from q.first failed (messageId event-1, type atm.balance-changed, delivery count 3): database unavailable',
          new Error('database unavailable'),
          context,
        ),
      );
    });

    it('should handle a message in the trace that its headers name', async () => {
      const publisher = { traceId: '0af7651916cd43dd8448eb211c80319c', spanId: 'b7ad6b7169203331' };
      let handledIn: SpanContext | undefined;
      const channel = await connectWith(
        aSubscription('q.one', () => {
          handledIn = trace.getActiveSpan()?.spanContext();
        }),
      );

      channel.deliver('q.one', 'event', {
        headers: { traceparent: `00-${publisher.traceId}-${publisher.spanId}-01` },
      });
      await settled();

      const [span] = spans.getFinishedSpans();
      expect(span).toMatchObject({
        name: 'process q.one',
        kind: SpanKind.CONSUMER,
        parentSpanContext: publisher,
        attributes: { 'messaging.system': 'rabbitmq' },
        status: { code: SpanStatusCode.UNSET },
      });
      expect(handledIn).toStrictEqual(span.spanContext());
    });

    it('should mark the span of a failed message without the text of the error, and log that in the same trace', async () => {
      let loggedIn: SpanContext | undefined;
      logError.mockImplementation(() => {
        loggedIn = trace.getActiveSpan()?.spanContext();
      });
      const channel = await connectWith(
        aSubscription('q.one', () => {
          throw new InvalidEventError('Key (id)=(1) already exists');
        }),
      );

      channel.deliver('q.one');
      await settled();

      const [span] = spans.getFinishedSpans();
      expect(span.status).toStrictEqual({ code: SpanStatusCode.ERROR });
      expect(span.attributes).toMatchObject({ 'error.type': 'InvalidEventError' });
      expect(loggedIn).toStrictEqual(span.spanContext());
    });

    it('should neither reject a message whose ack failed nor fail itself', async () => {
      const channel = await connectWith(aSubscription('q.first'));
      channel.ack.mockImplementationOnce(() => {
        throw new Error('write after end');
      });

      channel.deliver('q.first');

      await vi.waitFor(() =>
        expect(logError).toHaveBeenCalledWith('Settling a message failed: write after end', undefined, context),
      );
      expect(channel.reject).not.toHaveBeenCalled();
    });
  });

  describe('a broker cancel', () => {
    it('should consume the queue again on the same channel', async () => {
      const channel = await connectWith(aSubscription('q.first'));

      channel.cancelByBroker('q.first');

      expect(consumer.readiness()).toStrictEqual(['q.first: not consuming']);
      await vi.waitFor(() => expect(channel.consumes('q.first')).toBe(true));
      expect(channel.consume).toHaveBeenCalledTimes(2);
      expect(consumer.readiness()).toStrictEqual([]);
      expect(logWarn).toHaveBeenCalledWith('The broker cancelled the consumer of q.first', context);
    });

    it('should consume again only once while a resubscription is running', async () => {
      const channel = await connectWith(aSubscription('q.first'));
      const onMessage = consumeCallbackOf(channel);
      const declared = deferred<Replies.AssertExchange>();
      channel.assertExchange.mockReturnValueOnce(declared.promise);

      onMessage(null);
      onMessage(null);
      declared.resolve({ exchange: 'ex.vending-machines.events.unrouted' });

      await vi.waitFor(() => expect(channel.consume).toHaveBeenCalledTimes(2));
      await settled();
      expect(channel.consume).toHaveBeenCalledTimes(2);
    });

    it('should not consume again on a channel that was replaced', async () => {
      const first = await connectWith(aSubscription('q.first'));
      const onMessage = consumeCallbackOf(first);
      lastConnection().disconnect(first);
      const second = await lastConnection().connect();

      onMessage(null);
      await settled();

      expect(first.consume).toHaveBeenCalledOnce();
      expect(second.consumes('q.first')).toBe(true);
      expect(consumer.readiness()).toStrictEqual([]);
    });

    it('should not consume again once draining has started', async () => {
      const channel = await connectWith(aSubscription('q.first'));
      const onMessage = consumeCallbackOf(channel);
      await consumer.drain();

      onMessage(null);
      await settled();

      expect(channel.consume).toHaveBeenCalledOnce();
    });

    it('should report the failure when consuming the queue again fails', async () => {
      const channel = await connectWith(aSubscription('q.first'));
      channel.assertQueue.mockRejectedValueOnce(brokerRefusal('NOT_FOUND - no queue'));

      channel.cancelByBroker('q.first');

      await vi.waitFor(() =>
        expect(logError).toHaveBeenCalledWith(
          'Resubscribing to q.first failed: NOT_FOUND - no queue',
          undefined,
          context,
        ),
      );
      expect(consumer.readiness()).toStrictEqual(['q.first: NOT_FOUND - no queue']);
    });
  });

  describe('#listen', () => {
    const handler = vi.fn<Listener['handler']>();
    const onListening = vi.fn<Listener['onListening']>();
    const aListener: Listener = { routingKey: 'event.#', handler, onListening };

    beforeEach(() => {
      handler.mockReset();
      onListening.mockReset();
    });

    it('should listen to a queue that nobody else can use and that is gone with the connection', async () => {
      consumer.listen(aListener);
      const channel = await lastConnection().connect();

      expect(channel.assertQueue).toHaveBeenLastCalledWith('', { exclusive: true, durable: false, autoDelete: true });
      expect(channel.bindQueue).toHaveBeenLastCalledWith('amq.gen-1', 'ex.vending-machines.events.incoming', 'event.#');
      expect(channel.consume).toHaveBeenCalledWith('amq.gen-1', expect.any(Function), { noAck: true });
    });

    it('should do so after the queues of the subscriptions exist, which would miss an event otherwise', async () => {
      consumer.listen(aListener);
      const channel = await connectWith(aSubscription('q.first'));

      expect(channel.calls.filter((call) => call.startsWith('consume'))).toStrictEqual([
        'consume q.first',
        'consume amq.gen-1',
      ]);
    });

    it('should do so at once when the channel is already up', async () => {
      const channel = await connectWith(aSubscription('q.first'));

      consumer.listen(aListener);

      await vi.waitFor(() => expect(onListening).toHaveBeenCalledOnce());
      expect(channel.consumes('amq.gen-1')).toBe(true);
    });

    it('should not hold back a subscription that is made meanwhile', async () => {
      let subscribing: Promise<void> | undefined;
      onListening.mockImplementation(() => {
        subscribing = consumer.subscribe(aSubscription('q.late'));
      });
      consumer.listen(aListener);

      const channel = await lastConnection().connect();
      await subscribing;

      expect(channel.consumes('q.late')).toBe(true);
    });

    it('should hand each message to the handler', async () => {
      consumer.listen(aListener);
      const channel = await lastConnection().connect();

      channel.deliver('amq.gen-1', 'payload');

      expect(handler).toHaveBeenCalledWith(Buffer.from('payload'));
    });

    it('should say that it listens after each connect, once it does', async () => {
      const channel = new FakeChannel();
      onListening.mockImplementation(() => expect(channel.consumes('amq.gen-1')).toBe(true));
      consumer.listen(aListener);

      await lastConnection().connect(channel);
      expect(onListening).toHaveBeenCalledOnce();
      lastConnection().disconnect();
      await lastConnection().connect(channel);

      expect(onListening).toHaveBeenCalledTimes(2);
      expect(logError).not.toHaveBeenCalled();
    });

    it('should log a message whose handler throws, and go on', async () => {
      const error = new InvalidEventError('not an event');
      handler.mockImplementationOnce(() => {
        throw error;
      });
      consumer.listen(aListener);
      const channel = await lastConnection().connect();

      channel.deliver('amq.gen-1', 'first', { messageId: 'event-1', type: 'atm.created' });
      channel.deliver('amq.gen-1', 'second');

      expect(logError.mock.calls).toStrictEqual([
        [
          'Listening to a message failed (messageId event-1, type atm.created, delivery count 0): not an event',
          error,
          context,
        ],
      ]);
      expect(handler).toHaveBeenLastCalledWith(Buffer.from('second'));
    });

    it.each([
      { when: 'on connect', message: 'Setting up the consumer failed: ACCESS_REFUSED' },
      { when: 'when the channel is already up', message: 'Setting up a listener failed: ACCESS_REFUSED' },
    ])('should log why the broker refuses it $when, without saying that it listens', async ({ when, message }) => {
      const channel = new FakeChannel();
      channel.assertQueue.mockImplementation(async (queue) => {
        if (queue === '') {
          throw new Error('ACCESS_REFUSED');
        }
        return { queue, messageCount: 0, consumerCount: 0 };
      });
      if (when === 'on connect') {
        consumer.listen(aListener);
      }
      const subscribing = consumer.subscribe(aSubscription('q.first'));
      await lastConnection().connect(channel);
      await subscribing;
      if (when !== 'on connect') {
        consumer.listen(aListener);
      }

      await vi.waitFor(() => expect(logError).toHaveBeenCalledWith(message, undefined, context));
      expect(onListening).not.toHaveBeenCalled();
      expect(consumer.readiness()).toStrictEqual(['event.#: not listening']);
    });
  });

  describe('#readiness', () => {
    it('should report every subscription after the connection dropped', async () => {
      const channel = await connectWith(aSubscription('q.first'), aSubscription('q.second'));

      lastConnection().disconnect(channel);

      expect(consumer.readiness()).toStrictEqual(['q.first: not consuming', 'q.second: not consuming']);
    });

    it('should report a listener whenever it has no connection', async () => {
      consumer.listen({ routingKey: 'event.#', handler: () => undefined, onListening: () => undefined });
      const isDeaf = ['event.#: not listening'];
      expect(consumer.readiness()).toStrictEqual(isDeaf);

      const channel = await lastConnection().connect();
      expect(consumer.readiness()).toStrictEqual([]);
      lastConnection().disconnect(channel);
      expect(consumer.readiness()).toStrictEqual(isDeaf);
      await lastConnection().connect();

      expect(consumer.readiness()).toStrictEqual([]);
    });

    it('should report every subscription after only the channel closed', async () => {
      const channel = await connectWith(aSubscription('q.first'));

      channel.close();

      expect(consumer.readiness()).toStrictEqual(['q.first: not consuming']);
    });

    it("should report the broker's refusal when a later connect cannot set a subscription up", async () => {
      const subscribing = consumer.subscribe(aSubscription('q.first'));
      lastConnection().failToConnect();
      await subscribing;
      const channel = new FakeChannel();
      channel.assertQueue.mockRejectedValueOnce(brokerRefusal());

      await lastConnection().connect(channel);

      expect(consumer.readiness()).toStrictEqual([
        "q.first: PRECONDITION_FAILED - inequivalent arg 'x-delivery-limit'",
      ]);
      expect(logError).toHaveBeenCalledWith(
        "Setting up the consumer failed: PRECONDITION_FAILED - inequivalent arg 'x-delivery-limit'",
        undefined,
        context,
      );
    });
  });

  describe('#drain', () => {
    it('should cancel every consumer, then wait for the running handlers', async () => {
      const gate = deferred();
      const channel = await connectWith(
        aSubscription('q.first', () => gate.promise),
        aSubscription('q.second'),
      );
      const message = channel.deliver('q.first');
      let drained = false;

      const draining = consumer.drain().then(() => {
        drained = true;
      });
      await settled();

      expect(channel.cancel).toHaveBeenCalledTimes(2);
      expect(drained).toBe(false);
      gate.resolve();
      await draining;
      expect(channel.ack).toHaveBeenCalledWith(message);
    });

    it('should requeue a message delivered after the drain started without handing it to the handler', async () => {
      const handler = vi.fn<Subscription['handler']>();
      const channel = await connectWith(aSubscription('q.first', handler));
      const onMessage = consumeCallbackOf(channel);
      await consumer.drain();
      const message = aMessage();

      onMessage(message);

      expect(channel.nack).toHaveBeenCalledWith(message, false, true);
      expect(handler).not.toHaveBeenCalled();
    });

    it('should stop waiting for a stuck handler after the shutdown timeout', async () => {
      vi.useFakeTimers();
      const channel = await connectWith(aSubscription('q.first', () => new Promise<void>(() => undefined)));
      channel.deliver('q.first');
      let drained = false;

      const draining = consumer.drain().then(() => {
        drained = true;
      });
      await vi.advanceTimersByTimeAsync(999);
      expect(drained).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await draining;

      expect(logWarn).toHaveBeenCalledWith(
        '1 handler(s) still running after 1000 ms; their messages will be redelivered',
        context,
      );
    });

    it('should return as soon as the last handler finished', async () => {
      vi.useFakeTimers();
      const gate = deferred();
      const channel = await connectWith(aSubscription('q.first', () => gate.promise));
      channel.deliver('q.first');

      const draining = consumer.drain();
      gate.resolve();
      await vi.advanceTimersByTimeAsync(0);
      await draining;

      expect(logWarn).not.toHaveBeenCalled();
    });

    it('should finish draining when cancelling a consumer fails', async () => {
      const channel = await connectWith(aSubscription('q.first'));
      channel.cancel.mockRejectedValueOnce(illegalOperation());

      await expect(consumer.drain()).resolves.toBeUndefined();

      expect(logWarn).toHaveBeenCalledWith('Cancelling the consumer of q.first failed: Channel closed', context);
    });

    it('should drain without a connection', async () => {
      await expect(consumer.drain()).resolves.toBeUndefined();
    });
  });

  describe('#close', () => {
    it('should close the connection once', async () => {
      await connectWith(aSubscription('q.first'));

      await consumer.close();
      await consumer.close();

      expect(lastConnection().close).toHaveBeenCalledOnce();
    });

    it('should not open a connection when nothing subscribed', async () => {
      await consumer.close();

      expect(fakeConnect).not.toHaveBeenCalled();
    });

    it('should not consume on a connect that happens after draining started', async () => {
      const subscribing = consumer.subscribe(aSubscription('q.first'));
      lastConnection().failToConnect();
      await subscribing;
      await consumer.drain();

      const channel = await lastConnection().connect();

      expect(channel.consume).not.toHaveBeenCalled();
    });
  });
});
