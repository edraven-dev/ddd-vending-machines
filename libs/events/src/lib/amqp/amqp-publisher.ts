import { Inject, Injectable, Logger } from '@nestjs/common';
import { context, propagation, SpanKind, SpanStatusCode, trace } from '@opentelemetry/api';
import type { AmqpConnectionManager, ChannelWrapper } from 'amqp-connection-manager';
import type { Channel, Options } from 'amqplib';
import { closeConnection, openConnection } from './amqp-connection';
import { AMQP_OPTIONS, type AmqpOptions } from './amqp.options';
import { assertEventsExchange } from './amqp.topology';
import { deferred, isNack, messageOf, replyCodeOf, settleWithin } from './amqp.util';
import { INCOMING_EXCHANGE_NAME } from './constants';
import { PublishRefusedError } from './publish-refused.error';

export type PublishProperties = Pick<Options.Publish, 'messageId' | 'type' | 'timestamp' | 'headers'>;

@Injectable()
export class AmqpPublisher {
  private connection: AmqpConnectionManager | undefined;
  private channel: ChannelWrapper | undefined;
  private ready = false;
  private failure: string | undefined;
  private blocked: string | undefined;
  private closing: Promise<void> | undefined;
  private readonly pending = new Set<Promise<unknown>>();
  private readonly firstAttempt = deferred();

  constructor(
    @Inject(AMQP_OPTIONS) private readonly options: AmqpOptions,
    private readonly logger: Logger,
  ) {}

  open(): void {
    if (this.connection || this.closing) {
      return;
    }
    const connection = openConnection(this.options, 'publisher', this.logger);
    connection.on('connectFailed', ({ err }) => {
      this.failure = `connection failed: ${messageOf(err)}`;
      this.firstAttempt.resolve();
    });
    connection.on('disconnect', ({ err }) => {
      this.ready = false;
      this.failure = `disconnected: ${err ? messageOf(err) : 'closed'}`;
    });
    connection.on('blocked', ({ reason }) => {
      this.blocked = reason;
    });
    connection.on('unblocked', () => {
      this.blocked = undefined;
    });
    const channel = connection.createChannel({
      name: 'publisher',
      confirm: true,
      publishTimeout: this.options.publishTimeoutMs,
      setup: (raw: Channel) => this.setUp(raw),
    });
    channel.on('error', (error) => {
      this.failure = `setup failed: ${messageOf(error)}`;
      this.logger.error(`Setting up the publisher failed: ${messageOf(error)}`);
      if (replyCodeOf(error) === undefined) {
        this.firstAttempt.resolve();
      } else {
        this.firstAttempt.reject(error);
      }
    });
    this.connection = connection;
    this.channel = channel;
  }

  async waitForFirstAttempt(): Promise<void> {
    await settleWithin(this.firstAttempt.promise, this.options.startupTimeoutMs);
  }

  async publish(routingKey: string, content: Buffer, properties: PublishProperties = {}): Promise<void> {
    const channel = this.channel;
    if (!channel || this.closing) {
      throw new Error(`Publishing ${routingKey} failed: the publisher is ${this.closing ? 'closed' : 'not open'}`);
    }
    const span = trace.getTracer('events').startSpan(`publish ${routingKey}`, {
      kind: SpanKind.PRODUCER,
      attributes: { 'messaging.system': 'rabbitmq' },
    });
    // After an outage, the client sends the message again with the same headers, but outside of the trace
    const headers = { ...properties.headers };
    propagation.inject(trace.setSpan(context.active(), span), headers);
    const publishing = channel.publish(INCOMING_EXCHANGE_NAME, routingKey, content, {
      persistent: true,
      contentType: 'application/json',
      appId: this.options.appName,
      ...properties,
      headers,
    });
    this.pending.add(publishing);
    try {
      await publishing;
    } catch (error) {
      const reason = messageOf(error);
      span.setStatus({ code: SpanStatusCode.ERROR, message: reason });
      const message = `Publishing ${routingKey} failed: ${reason}`;
      throw isNack(error) ? new PublishRefusedError(message, { cause: error }) : new Error(message, { cause: error });
    } finally {
      span.end();
      this.pending.delete(publishing);
    }
  }

  readiness(): string | undefined {
    if (this.closing) {
      return 'publisher: closed';
    }
    if (!this.connection) {
      return 'publisher: not started';
    }
    if (this.blocked !== undefined) {
      return `publisher: blocked by the broker (${this.blocked})`;
    }
    return this.ready ? undefined : `publisher: ${this.failure ?? 'connecting'}`;
  }

  close(): Promise<void> {
    this.closing ??= this.shutDown();
    return this.closing;
  }

  private async setUp(channel: Channel): Promise<void> {
    channel.once('close', () => {
      this.ready = false;
    });
    await assertEventsExchange(channel);
    this.ready = true;
    this.failure = undefined;
    this.firstAttempt.resolve();
  }

  private async shutDown(): Promise<void> {
    await Promise.allSettled(this.pending);
    await closeConnection(this.connection, this.logger);
  }
}
