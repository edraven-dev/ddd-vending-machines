import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import { LoggerModule } from '@vending-machines/logger';
import type { MockInstance } from 'vitest';
import { recordSpans } from '../../../../tools/vitest/record-spans';
import { AmqpPublisher } from '../lib/amqp/amqp-publisher';
import { AMQP_OPTIONS, resolveAmqpOptions } from '../lib/amqp/amqp.options';
import { deferred } from '../lib/amqp/amqp.util';
import { PublishRefusedError } from '../lib/amqp/publish-refused.error';
import {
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
});
const context = 'AmqpPublisher';
const refusedOnEveryAddress = (): AggregateError =>
  new AggregateError([new Error('connect ECONNREFUSED ::1:5672'), new Error('connect ECONNREFUSED 127.0.0.1:5672')]);
const exchangeDeclarations = [
  'assertExchange ex.vending-machines.events.unrouted',
  'assertQueue q.unrouted',
  'bindQueue q.unrouted',
  'assertExchange ex.vending-machines.events',
  'assertExchange ex.vending-machines.events.incoming',
  'bindExchange ex.vending-machines.events',
];

describe('AmqpPublisher', () => {
  const spans = recordSpans();
  let publisher: AmqpPublisher;
  let logInfo: MockInstance<typeof Logger.log>;
  let logWarn: MockInstance<typeof Logger.warn>;
  let logError: MockInstance<typeof Logger.error>;

  const openAndConnect = async (channel = new FakeChannel()): Promise<FakeChannel> => {
    publisher.open();
    return lastConnection().connect(channel);
  };

  beforeEach(async () => {
    connections.length = 0;
    const module = await Test.createTestingModule({
      imports: [LoggerModule],
      providers: [AmqpPublisher, { provide: AMQP_OPTIONS, useValue: options }],
    }).compile();
    publisher = module.get(AmqpPublisher);
    logInfo = vi.spyOn(Logger, 'log').mockImplementation(() => undefined);
    logWarn = vi.spyOn(Logger, 'warn').mockImplementation(() => undefined);
    logError = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
  });

  afterEach(async () => {
    vi.useRealTimers();
    await publisher.close();
    vi.restoreAllMocks();
  });

  describe('#open', () => {
    it('should open a connection named after the app with a confirm channel bounded by the publish timeout', () => {
      publisher.open();

      expect(fakeConnect).toHaveBeenCalledWith('amqp://user:secret@localhost:5672/vhost', {
        heartbeatIntervalInSeconds: 5,
        reconnectTimeInSeconds: 5,
        connectionOptions: { timeout: 5_000, clientProperties: { connection_name: 'test-app:publisher' } },
      });
      expect(lastConnection().wrapper.options).toMatchObject({
        name: 'publisher',
        confirm: true,
        publishTimeout: 10_000,
      });
    });

    it('should open the connection only once', () => {
      publisher.open();
      publisher.open();

      expect(fakeConnect).toHaveBeenCalledOnce();
    });

    it('should declare the events exchange on every new channel', async () => {
      const first = await openAndConnect();
      lastConnection().disconnect(first);
      const second = await lastConnection().connect();

      expect(first.calls).toStrictEqual(exchangeDeclarations);
      expect(second.calls).toStrictEqual(exchangeDeclarations);
    });

    it('should not open once closed', async () => {
      await publisher.close();

      publisher.open();

      expect(fakeConnect).not.toHaveBeenCalled();
    });
  });

  describe('#waitForFirstAttempt', () => {
    it('should resolve once the first channel is set up', async () => {
      publisher.open();
      const waiting = publisher.waitForFirstAttempt();

      await lastConnection().connect();

      await expect(waiting).resolves.toBeUndefined();
      expect(publisher.readiness()).toBeUndefined();
    });

    it('should resolve, not ready, when the first connection attempt fails', async () => {
      publisher.open();
      const waiting = publisher.waitForFirstAttempt();

      lastConnection().failToConnect('connect ECONNREFUSED 127.0.0.1:5672');

      await expect(waiting).resolves.toBeUndefined();
      expect(publisher.readiness()).toBe('publisher: connection failed: connect ECONNREFUSED 127.0.0.1:5672');
    });

    it('should report the reason for every address when connecting to all of them fails', async () => {
      publisher.open();
      const waiting = publisher.waitForFirstAttempt();

      lastConnection().failToConnect(refusedOnEveryAddress());

      await expect(waiting).resolves.toBeUndefined();
      expect(publisher.readiness()).toBe(
        'publisher: connection failed: connect ECONNREFUSED ::1:5672, connect ECONNREFUSED 127.0.0.1:5672',
      );
    });

    it("should reject with the broker's error when the broker refuses the setup", async () => {
      const refusal = brokerRefusal("PRECONDITION_FAILED - inequivalent arg 'alternate-exchange'");
      const channel = new FakeChannel();
      channel.assertExchange.mockResolvedValueOnce({ exchange: 'unrouted' });
      channel.assertExchange.mockRejectedValueOnce(refusal);
      publisher.open();
      const waiting = publisher.waitForFirstAttempt();

      await lastConnection().connect(channel);

      await expect(waiting).rejects.toBe(refusal);
    });

    it('should resolve, not ready, when the setup fails for another reason', async () => {
      const channel = new FakeChannel();
      channel.assertExchange.mockRejectedValueOnce(illegalOperation('Connection closing'));
      publisher.open();
      const waiting = publisher.waitForFirstAttempt();

      await lastConnection().connect(channel);

      await expect(waiting).resolves.toBeUndefined();
      expect(publisher.readiness()).toBe('publisher: setup failed: Connection closing');
    });

    it('should stop waiting after the startup timeout', async () => {
      vi.useFakeTimers();
      publisher.open();
      let waited = false;

      const waiting = publisher.waitForFirstAttempt().then(() => {
        waited = true;
      });
      await vi.advanceTimersByTimeAsync(999);
      expect(waited).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await waiting;

      expect(publisher.readiness()).toBe('publisher: connecting');
    });
  });

  describe('#publish', () => {
    it('should reject before the publisher is open', async () => {
      await expect(publisher.publish('event.atm.created', Buffer.from('{}'))).rejects.toThrow(
        'Publishing event.atm.created failed: the publisher is not open',
      );
    });

    it('should publish persistent JSON to the exchange for incoming events, sent by the app', async () => {
      await openAndConnect();

      await publisher.publish('event.atm.created', Buffer.from('{}'), {
        messageId: 'event-1',
        type: 'atm.created',
        timestamp: 1_796_724_000,
      });

      expect(lastConnection().wrapper.publish).toHaveBeenCalledWith(
        'ex.vending-machines.events.incoming',
        'event.atm.created',
        Buffer.from('{}'),
        {
          persistent: true,
          contentType: 'application/json',
          appId: 'test-app',
          messageId: 'event-1',
          type: 'atm.created',
          timestamp: 1_796_724_000,
          headers: { traceparent: expect.any(String) },
        },
      );
    });

    it('should pass the trace of the caller on in the headers', async () => {
      await openAndConnect();

      const caller = await trace.getTracer('spec').startActiveSpan('caller', async (span) => {
        await publisher.publish('event.atm.created', Buffer.from('{}'), { headers: { own: 'header' } });
        return span.spanContext();
      });

      const [span] = spans.getFinishedSpans();
      expect(span).toMatchObject({
        name: 'publish event.atm.created',
        kind: SpanKind.PRODUCER,
        parentSpanContext: caller,
        attributes: { 'messaging.system': 'rabbitmq' },
        status: { code: SpanStatusCode.UNSET },
      });
      const [[, , , properties]] = lastConnection().wrapper.publish.mock.calls;
      expect(properties?.headers).toStrictEqual({
        own: 'header',
        traceparent: `00-${caller.traceId}-${span.spanContext().spanId}-01`,
      });
    });

    it('should mark the span as failed, with the reason', async () => {
      await openAndConnect();
      lastConnection().wrapper.publish.mockRejectedValueOnce(new Error('timeout'));

      await expect(publisher.publish('event.atm.created', Buffer.from('{}'))).rejects.toThrow('timeout');

      const [span] = spans.getFinishedSpans();
      expect(span.status).toStrictEqual({ code: SpanStatusCode.ERROR, message: 'timeout' });
    });

    it.each(['timeout', 'message nacked', 'channel closed'])(
      'should name the routing key and keep the cause when publishing fails with "%s"',
      async (reason) => {
        await openAndConnect();
        const failure = new Error(reason);
        lastConnection().wrapper.publish.mockRejectedValueOnce(failure);

        const publishing = publisher.publish('event.atm.created', Buffer.from('{}'));

        await expect(publishing).rejects.toThrow(`Publishing event.atm.created failed: ${reason}`);
        await expect(publishing).rejects.toMatchObject({ cause: failure });
      },
    );

    it.each([
      { reason: 'message nacked', refused: true },
      { reason: 'timeout', refused: false },
      { reason: 'channel closed', refused: false },
    ])('should tell a refusal by the broker from other failures: "$reason"', async ({ reason, refused }) => {
      await openAndConnect();
      lastConnection().wrapper.publish.mockRejectedValueOnce(new Error(reason));

      const failure = await publisher.publish('event.atm.created', Buffer.from('{}')).catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(Error);
      expect(failure instanceof PublishRefusedError).toBe(refused);
    });

    it('should reject once the publisher is closed', async () => {
      await openAndConnect();
      await publisher.close();

      await expect(publisher.publish('event.atm.created', Buffer.from('{}'))).rejects.toThrow(
        'Publishing event.atm.created failed: the publisher is closed',
      );
    });
  });

  describe('#readiness', () => {
    it('should follow the connection, the channel and flow control', async () => {
      expect(publisher.readiness()).toBe('publisher: not started');
      publisher.open();
      expect(publisher.readiness()).toBe('publisher: connecting');

      const first = await lastConnection().connect();
      expect(publisher.readiness()).toBeUndefined();

      lastConnection().block('low on memory');
      expect(publisher.readiness()).toBe('publisher: blocked by the broker (low on memory)');
      lastConnection().unblock();
      expect(publisher.readiness()).toBeUndefined();

      lastConnection().disconnect(first, new Error('Heartbeat timeout'));
      expect(publisher.readiness()).toBe('publisher: disconnected: Heartbeat timeout');

      const second = await lastConnection().connect();
      expect(publisher.readiness()).toBeUndefined();

      second.close();
      expect(publisher.readiness()).toBe('publisher: connecting');
    });

    it("should report the broker's refusal of the setup", async () => {
      const channel = new FakeChannel();
      channel.assertExchange.mockRejectedValueOnce(brokerRefusal());

      await openAndConnect(channel);

      expect(publisher.readiness()).toBe(
        "publisher: setup failed: PRECONDITION_FAILED - inequivalent arg 'x-delivery-limit'",
      );
      expect(logError).toHaveBeenCalledWith(
        "Setting up the publisher failed: PRECONDITION_FAILED - inequivalent arg 'x-delivery-limit'",
        undefined,
        context,
      );
    });

    it('should report closed once closing started', async () => {
      await openAndConnect();

      void publisher.close();

      expect(publisher.readiness()).toBe('publisher: closed');
    });
  });

  describe('#close', () => {
    it('should wait for pending publishes before closing the connection', async () => {
      await openAndConnect();
      const confirm = deferred<boolean>();
      lastConnection().wrapper.publish.mockReturnValueOnce(confirm.promise);
      const publishing = publisher.publish('event.atm.created', Buffer.from('{}'));
      let closed = false;

      const closing = publisher.close().then(() => {
        closed = true;
      });
      await settled();

      expect(closed).toBe(false);
      expect(lastConnection().close).not.toHaveBeenCalled();
      confirm.resolve(true);
      await Promise.all([publishing, closing]);
      expect(lastConnection().close).toHaveBeenCalledOnce();
    });

    it('should close the connection once', async () => {
      await openAndConnect();

      await publisher.close();
      await publisher.close();

      expect(lastConnection().close).toHaveBeenCalledOnce();
    });

    it('should close without having been opened', async () => {
      await expect(publisher.close()).resolves.toBeUndefined();
    });
  });

  describe('logging', () => {
    it('should log a failed connection attempt with the broker address but without the password', () => {
      publisher.open();

      lastConnection().failToConnect('connect ECONNREFUSED 127.0.0.1:5672');

      expect(logError).toHaveBeenCalledWith(
        'Connecting to amqp://localhost:5672/vhost failed: connect ECONNREFUSED 127.0.0.1:5672',
        undefined,
        context,
      );
      expect(JSON.stringify(logError.mock.calls)).not.toContain('secret');
    });

    it('should log the reason for every address when connecting to all of them fails', () => {
      publisher.open();

      lastConnection().failToConnect(refusedOnEveryAddress());

      expect(logError).toHaveBeenCalledWith(
        'Connecting to amqp://localhost:5672/vhost failed: connect ECONNREFUSED ::1:5672, connect ECONNREFUSED 127.0.0.1:5672',
        undefined,
        context,
      );
    });

    it('should log disconnects and flow control', async () => {
      const channel = await openAndConnect();

      lastConnection().block('low on memory');
      lastConnection().unblock();
      lastConnection().disconnect(channel, new Error('Heartbeat timeout'));

      expect(logWarn).toHaveBeenCalledWith('The broker blocked the connection: low on memory', context);
      expect(logInfo).toHaveBeenCalledWith('The broker unblocked the connection', context);
      expect(logWarn).toHaveBeenCalledWith('Disconnected from amqp://localhost:5672/vhost: Heartbeat timeout', context);
    });
  });
});
