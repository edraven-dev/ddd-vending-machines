import { Inject, Injectable, Logger } from '@nestjs/common';
import { propagation, ROOT_CONTEXT, type Span, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import type { AmqpConnectionManager } from 'amqp-connection-manager';
import type { Channel, ConsumeMessage } from 'amqplib';
import { InvalidEventError } from '../invalid-event.error';
import { closeConnection, openConnection } from './amqp-connection';
import { AMQP_OPTIONS, type AmqpOptions } from './amqp.options';
import { assertEventsExchange, assertSubscription, assertTemporaryQueue } from './amqp.topology';
import { type Deferred, deferred, isIllegalOperation, messageOf, replyCodeOf, settleWithin } from './amqp.util';

export interface Subscription {
  queue: string;
  routingKey: string;
  handler: (content: Buffer) => Promise<void> | void;
}

export interface Listener {
  routingKey: string;
  handler: (content: Buffer) => void;
  /** Called whenever it starts to listen, so also after a lost connection */
  onListening: () => void;
}

interface SubscriptionState extends Subscription {
  consumerTag: string | undefined;
  channel: Channel | undefined;
  lastError: string | undefined;
  resubscribing: boolean;
  firstAttempt: Deferred<void>;
}

interface ListenerState extends Listener {
  channel: Channel | undefined;
}

const describeMessage = (message: ConsumeMessage): string => {
  const { messageId, type, headers } = message.properties;
  const deliveryCount: unknown = headers?.['x-delivery-count'];
  return [
    `messageId ${typeof messageId === 'string' ? messageId : '-'}`,
    `type ${typeof type === 'string' ? type : '-'}`,
    `delivery count ${typeof deliveryCount === 'number' ? deliveryCount : 0}`,
  ].join(', ');
};

@Injectable()
export class AmqpConsumer {
  private connection: AmqpConnectionManager | undefined;
  private channel: Channel | undefined;
  private channelReady = false;
  private closing = false;
  private closed: Promise<void> | undefined;
  private startupDeadline: Promise<void> | undefined;
  private readonly firstConnectionFailed = deferred();
  private readonly subscriptions = new Map<string, SubscriptionState>();
  private readonly listeners: ListenerState[] = [];
  private readonly inFlight = new Set<Promise<void>>();

  constructor(
    @Inject(AMQP_OPTIONS) private readonly options: AmqpOptions,
    private readonly logger: Logger,
  ) {}

  async subscribe(subscription: Subscription): Promise<void> {
    if (this.closing) {
      throw new Error(`Subscribing to ${subscription.queue} failed: the consumer is closed`);
    }
    if (this.subscriptions.has(subscription.queue)) {
      throw new Error(`${subscription.queue} already has a subscription`);
    }
    const state: SubscriptionState = {
      ...subscription,
      consumerTag: undefined,
      channel: undefined,
      lastError: undefined,
      resubscribing: false,
      firstAttempt: deferred(),
    };
    this.subscriptions.set(subscription.queue, state);
    this.open();
    const channel = this.channel;
    try {
      if (channel && this.channelReady) {
        await this.setUpSubscription(channel, state);
      } else {
        await Promise.race([state.firstAttempt.promise, this.firstConnectionFailed.promise, this.waitForStartup()]);
      }
    } catch (error) {
      if (replyCodeOf(error) === undefined) {
        return;
      }
      this.subscriptions.delete(subscription.queue);
      throw error;
    }
  }

  /** Every instance of the app gets every message, but none that was sent while it had no connection. */
  listen(listener: Listener): void {
    const state: ListenerState = { ...listener, channel: undefined };
    this.listeners.push(state);
    this.open();
    if (this.channel && this.channelReady) {
      this.setUpListener(this.channel, state).catch((error: unknown) =>
        this.logger.error(`Setting up a listener failed: ${messageOf(error)}`),
      );
    }
  }

  readiness(): string[] {
    const subscriptions = [...this.subscriptions.values()]
      .filter(({ consumerTag, channel }) => !consumerTag || !this.channel || channel !== this.channel)
      .map(({ queue, lastError }) => `${queue}: ${lastError ?? 'not consuming'}`);
    const listeners = this.listeners
      .filter(({ channel }) => !channel || channel !== this.channel)
      .map(({ routingKey }) => `${routingKey}: not listening`);
    return [...subscriptions, ...listeners];
  }

  async drain(): Promise<void> {
    this.closing = true;
    const channel = this.channel;
    for (const subscription of this.subscriptions.values()) {
      const { consumerTag } = subscription;
      subscription.consumerTag = undefined;
      if (!channel || !consumerTag || subscription.channel !== channel) {
        continue;
      }
      try {
        await channel.cancel(consumerTag);
      } catch (error) {
        this.logger.warn(`Cancelling the consumer of ${subscription.queue} failed: ${messageOf(error)}`);
      }
    }
    const finished = await settleWithin(Promise.allSettled(this.inFlight), this.options.shutdownTimeoutMs);
    if (finished === undefined) {
      this.logger.warn(
        `${this.inFlight.size} handler(s) still running after ${this.options.shutdownTimeoutMs} ms; their messages will be redelivered`,
      );
    }
  }

  close(): Promise<void> {
    this.closing = true;
    this.closed ??= closeConnection(this.connection, this.logger);
    return this.closed;
  }

  private open(): void {
    if (this.connection) {
      return;
    }
    const connection = openConnection(this.options, 'consumer', this.logger);
    connection.on('connectFailed', () => this.firstConnectionFailed.resolve());
    connection.on('disconnect', () => this.forgetChannel());
    const wrapper = connection.createChannel({
      name: 'consumer',
      confirm: false,
      setup: (channel: Channel) => this.setUp(channel),
    });
    wrapper.on('error', (error) => this.logger.error(`Setting up the consumer failed: ${messageOf(error)}`));
    this.connection = connection;
  }

  private waitForStartup(): Promise<void> {
    this.startupDeadline ??= new Promise((resolve) => {
      setTimeout(resolve, this.options.startupTimeoutMs).unref();
    });
    return this.startupDeadline;
  }

  private async setUp(channel: Channel): Promise<void> {
    if (this.closing) {
      return;
    }
    this.channel = channel;
    this.channelReady = false;
    channel.once('close', () => {
      if (this.channel === channel) {
        this.forgetChannel();
      }
    });
    await channel.prefetch(this.options.prefetch);
    for (const subscription of this.subscriptions.values()) {
      await this.setUpSubscription(channel, subscription);
    }
    if (this.channel === channel) {
      this.channelReady = true;
    }
    await Promise.all(this.listeners.map((listener) => this.setUpListener(channel, listener)));
  }

  private async setUpSubscription(channel: Channel, subscription: SubscriptionState): Promise<void> {
    try {
      await assertEventsExchange(channel);
      await assertSubscription(channel, subscription, this.options);
      const { consumerTag } = await channel.consume(subscription.queue, (message) => {
        void this.onMessage(channel, subscription, message);
      });
      subscription.consumerTag = consumerTag;
      subscription.channel = channel;
      subscription.lastError = undefined;
      subscription.firstAttempt.resolve();
    } catch (error) {
      subscription.lastError = messageOf(error);
      subscription.firstAttempt.reject(error);
      throw error;
    }
  }

  private async setUpListener(channel: Channel, listener: ListenerState): Promise<void> {
    await assertEventsExchange(channel);
    const queue = await assertTemporaryQueue(channel, listener.routingKey);
    await channel.consume(queue, (message) => message && this.hear(listener.handler, message), { noAck: true });
    listener.channel = channel;
    listener.onListening();
  }

  private hear(handler: Listener['handler'], message: ConsumeMessage): void {
    try {
      handler(message.content);
    } catch (error) {
      // Thrown on, it would close the connection
      this.logger.error(`Listening to a message failed (${describeMessage(message)}): ${messageOf(error)}`, error);
    }
  }

  private async onMessage(
    channel: Channel,
    subscription: SubscriptionState,
    message: ConsumeMessage | null,
  ): Promise<void> {
    if (message === null) {
      this.onCancel(channel, subscription);
      return;
    }
    if (this.closing) {
      this.settle(() => channel.nack(message, false, true));
      return;
    }
    const handling = trace
      .getTracer('events')
      .startActiveSpan(
        `process ${subscription.queue}`,
        { kind: SpanKind.CONSUMER, attributes: { 'messaging.system': 'rabbitmq' } },
        propagation.extract(ROOT_CONTEXT, message.properties.headers ?? {}),
        (span) => this.handle(channel, subscription, message, span).finally(() => span.end()),
      );
    this.inFlight.add(handling);
    try {
      await handling;
    } finally {
      this.inFlight.delete(handling);
    }
  }

  private async handle(
    channel: Channel,
    subscription: SubscriptionState,
    message: ConsumeMessage,
    span: Span,
  ): Promise<void> {
    try {
      await subscription.handler(message.content);
    } catch (error) {
      // Without the message of the error, which can quote a row
      span.setAttribute('error.type', error instanceof Error ? error.name : typeof error);
      span.setStatus({ code: SpanStatusCode.ERROR });
      this.logger.error(
        `Handling a message from ${subscription.queue} failed (${describeMessage(message)}): ${messageOf(error)}`,
        error,
      );
      this.settle(() => channel.reject(message, !(error instanceof InvalidEventError)));
      return;
    }
    this.settle(() => channel.ack(message));
  }

  private settle(settle: () => void): void {
    try {
      settle();
    } catch (error) {
      if (!isIllegalOperation(error)) {
        this.logger.error(`Settling a message failed: ${messageOf(error)}`);
      }
    }
  }

  private onCancel(channel: Channel, subscription: SubscriptionState): void {
    if (subscription.channel === channel) {
      subscription.consumerTag = undefined;
    }
    this.logger.warn(`The broker cancelled the consumer of ${subscription.queue}`);
    if (this.closing || this.channel !== channel || subscription.resubscribing) {
      return;
    }
    subscription.resubscribing = true;
    void this.setUpSubscription(channel, subscription)
      .catch((error: unknown) =>
        this.logger.error(`Resubscribing to ${subscription.queue} failed: ${messageOf(error)}`),
      )
      .finally(() => {
        subscription.resubscribing = false;
      });
  }

  private forgetChannel(): void {
    this.channel = undefined;
    this.channelReady = false;
    for (const subscription of this.subscriptions.values()) {
      subscription.consumerTag = undefined;
      subscription.channel = undefined;
    }
  }
}
